import type { Call, CallSession } from "@/types";
import * as Engine from "../routing/routing.engine";
import * as Flow from "../telephony/exotel.flow";
import type { EngineCtx } from "../routing/routing.engine";

/**
 * Calls whose end Exotel never reported (2026-11-30).
 *
 * Exotel reports nothing between ringing an agent and the end of the call, and the end step
 * (flow "end" / "voicemail") is skipped when the caller hangs up while an agent is ringing.
 * Such calls stayed "connecting": the agent's pop-up said "You are getting a call" forever and
 * no missed-call reminder was made. This asks Exotel for each open call older than `minAgeMs`
 * and closes the ones Exotel says have ended:
 *  - inbound, a recording exists  -> the rung agent answered: answered, then completed;
 *  - inbound, no recording        -> the caller hung up: missed + callback reminder (Engine.hangup);
 *  - outbound                     -> the normal end-of-call status handling.
 * Calls still in progress are left alone. The 6-hour database job (tc_close_stale_calls) stays
 * as the last resort.
 */
const ENDED = new Set(["completed", "no-answer", "busy", "failed", "canceled"]);

export async function closeEndedCalls(ctx: EngineCtx, opts: { minAgeMs?: number; limit?: number; ids?: string[] } = {}) {
  const lookup = ctx.provider.callStatus?.bind(ctx.provider);
  if (!lookup || ctx.provider.isSimulation) return { checked: 0, closed: 0 };
  const cutoff = ctx.now.getTime() - (opts.minAgeMs ?? 2 * 60_000);
  const open = (await ctx.store.list<Call>("calls", {
    eq: { provider: ctx.provider.name }, order: { column: "started_at", ascending: false }, limit: 200,
  })).filter((c) => !c.ended_at && c.provider_call_id && new Date(c.started_at).getTime() < cutoff && (!opts.ids || opts.ids.includes(c.id))).slice(0, opts.limit ?? 20);

  let closed = 0;
  const errors: string[] = [];
  for (const call of open) {
    try {
      const st = await lookup(call.provider_call_id!);
      if (!st || !ENDED.has(st.status)) continue;
      const at = st.endedAt && Date.parse(st.endedAt) <= ctx.now.getTime() ? new Date(st.endedAt) : ctx.now;
      const c = { ...ctx, now: at };
      if (call.direction === "outbound") {
        await Flow.outboundStatus(c, { CallSid: call.provider_call_id!, Status: st.status, EventType: "terminal", ConversationDuration: st.recordingUrl ? st.durationSec : 0, RecordingUrl: st.recordingUrl ?? undefined });
      } else {
        const [session] = await ctx.store.list<CallSession>("call_sessions", { eq: { call_id: call.id }, limit: 1 });
        // (not while a same-call transfer rang: that recording is the first agent's conversation)
        if (session?.state === "dialing" && st.recordingUrl && !session.context.handover?.started) {
          // the Connect applet records only a connected call: the rung agent answered
          await Engine.handleDialResult({ ...c, now: new Date(call.started_at) }, call.id, "answered").catch(() => undefined);
        }
        if (session) await Engine.hangup(c, call.id);
        await Flow.saveRecording(c, call.id, st.recordingUrl ?? undefined, "call");
        await ctx.store.update<Call>("calls", call.id, { route_reason: `${call.route_reason ? `${call.route_reason}; ` : ""}closed after Exotel reported the call ended (${st.status})`.slice(0, 1000) });
      }
      closed++;
    } catch (e) {
      errors.push(`${call.id.slice(0, 8)}: ${(e as Error).message}`.slice(0, 200));
    }
  }
  return { checked: open.length, closed, ...(errors.length ? { errors: errors.slice(0, 5) } : {}) };
}

/**
 * While someone is looking at a live call (dashboard "On a call now", call page, live list), ask
 * Exotel whether it has ended, so the Transfer box disappears within seconds when the caller hangs
 * up first (2026-12-01). Before, Exotel reported nothing and the call looked live until the
 * 2-minute job closed it. At most one lookup per call every 4 s (the ringing pop-up asks that often, 2026-12-02) (per server instance), only for
 * open calls at least 15 s old; errors are ignored (the 2-minute job still runs).
 */
const lastLook = new Map<string, number>();
export function forgetLookups() { lastLook.clear(); }
export async function refreshIfEnded(ctx: EngineCtx, calls: Pick<Call, "id" | "ended_at" | "provider" | "provider_call_id" | "started_at">[]) {
  if (!ctx.provider.callStatus || ctx.provider.isSimulation) return 0;
  const now = ctx.now.getTime();
  const due = calls.filter((c) => !c.ended_at && c.provider === ctx.provider.name && c.provider_call_id
    && now - new Date(c.started_at).getTime() >= 15_000 && now - (lastLook.get(c.id) ?? 0) >= 4_000).slice(0, 5);
  if (!due.length) return 0;
  for (const c of due) lastLook.set(c.id, now);
  if (lastLook.size > 500) for (const [k, t] of lastLook) if (now - t > 60_000) lastLook.delete(k);
  try {
    return (await closeEndedCalls(ctx, { minAgeMs: 15_000, ids: due.map((c) => c.id), limit: 5 })).closed;
  } catch { return 0; }
}
