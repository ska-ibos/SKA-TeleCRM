import { describe, expect, it } from "vitest";
import * as Flow from "@/lib/telephony/exotel.flow";
import { MemoryStore } from "@/lib/data/memory.store";
import { closeEndedCalls } from "@/lib/services/stale-calls.service";
import { liveCalls } from "@/lib/services/call.service";
import { ringingFor, RING_WINDOW_MS } from "@/lib/utils/alerts";
import type { ProviderCallStatus, TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, Reminder, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/**
 * 2026-11-30: calls whose end Exotel never reported stayed "connecting", and the agent's pop-up
 * said "You are getting a call" forever.
 */
async function setupLive(statuses: Record<string, ProviderCallStatus | null>) {
  const store = new MemoryStore();
  await setPrompts(store);
  const asked: string[] = [];
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async () => ({ providerCallId: "CA-out" }),
    callStatus: async (sid) => { asked.push(sid); return statuses[sid] ?? null; },
  };
  const team = await store.list<TeamMember>("team_members");
  const jinofer = team.find((m) => m.full_name === "Jinofer")!;
  await store.update("team_members", jinofer.id, { phone: "+919811100001" });
  const ctx = (now: Date): EngineCtx => ({ store, provider: live, now });
  const q = (CallSid: string, extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams => ({ CallSid, CallFrom: "09909022001", CallTo: "09513886363", ...extra });
  const callOf = async (s: string) => (await store.list<Call>("calls", { eq: { provider_call_id: s } }))[0];
  /** Key 1: the CRM desk (Jinofer) is rung; the end is never reported. */
  const ringing = async (sid: string, now = MON_11AM) => {
    await Flow.start(ctx(now), q(sid));
    await Flow.gather(ctx(now), q(sid));
    await Flow.input(ctx(now), q(sid, { digits: '"1"' }));
    await Flow.connect(ctx(now), q(sid));
    return callOf(sid);
  };
  return { store, asked, ctx, ringing, callOf, jinofer };
}
const ended = (status: string, extra: Partial<ProviderCallStatus> = {}): ProviderCallStatus => ({ status, durationSec: 40, recordingUrl: null, endedAt: null, ...extra });

describe("the incoming-call pop-up", () => {
  it("rings only for a short while after the ring started", () => {
    const start = Date.parse("2026-11-30T05:43:00Z");
    const call = { id: "c1", status: "connecting", direction: "inbound", routed_agent_id: "m1", started_at: new Date(start - 60_000).toISOString(), ringing_since: new Date(start).toISOString() };
    expect(ringingFor([call], "m1", [], start + 10_000)).toHaveLength(1);
    expect(ringingFor([call], "m1", [], start + RING_WINDOW_MS + 1)).toEqual([]);
    // without ringing_since, the start of the call counts
    const { ringing_since: _, ...old } = call;
    expect(ringingFor([old], "m1", [], start + RING_WINDOW_MS)).toEqual([]);
  });

  it("live calls carry when the current ring started", async () => {
    const t = await setupLive({});
    const call = await t.ringing("CA-1");
    const [row] = await liveCalls(t.store);
    expect(row.id).toBe(call.id);
    expect(Date.parse(row.ringing_since!)).toBeGreaterThan(0);
  });
});

describe("closing calls whose end Exotel never reported", () => {
  it("the caller hung up while the agent rang: missed + callback reminder", async () => {
    const t = await setupLive({ "CA-1": ended("completed") });
    const call = await t.ringing("CA-1");
    const r = await closeEndedCalls(t.ctx(at(MON_11AM, 0.1)));
    expect(r).toEqual({ checked: 1, closed: 1 });
    const closed = (await t.store.get<Call>("calls", call.id))!;
    expect(closed).toMatchObject({ status: "missed" });
    expect(closed.ended_at).not.toBeNull();
    expect(closed.route_reason).toContain("closed after Exotel reported the call ended (completed)");
    expect(await t.store.list<Reminder>("reminders", { eq: { call_id: call.id } })).toHaveLength(1);
    expect(await liveCalls(t.store)).toEqual([]);
  });

  it("a recording exists: the rung agent answered, and the recording is kept", async () => {
    const t = await setupLive({ "CA-2": ended("completed", { durationSec: 300, recordingUrl: "https://recordings.exotel.com/a.mp3" }) });
    const call = await t.ringing("CA-2");
    await closeEndedCalls(t.ctx(at(MON_11AM, 0.2)));
    const closed = (await t.store.get<Call>("calls", call.id))!;
    expect(closed).toMatchObject({ status: "completed", answered_agent_id: t.jinofer.id });
    expect(await t.store.list<Reminder>("reminders", { eq: { call_id: call.id } })).toEqual([]);
    expect(await t.store.list<{ call_id: string }>("recordings", { eq: { call_id: call.id } })).toHaveLength(1);
  });

  it("leaves calls in progress, unknown to Exotel, or younger than 2 minutes alone", async () => {
    const t = await setupLive({ "CA-3": ended("in-progress"), "CA-4": null, "CA-5": ended("completed") });
    await t.ringing("CA-3");
    await t.ringing("CA-4");
    await t.ringing("CA-5", at(MON_11AM, 0.1)); // started 1 minute before the check
    const r = await closeEndedCalls(t.ctx(at(MON_11AM, 0.1 + 1 / 60)));
    expect(r).toEqual({ checked: 2, closed: 0 });
    expect(t.asked.sort()).toEqual(["CA-3", "CA-4"]);
    expect((await liveCalls(t.store)).length).toBe(3);
  });

  it("does nothing on the simulated line", async () => {
    const store = new MemoryStore();
    const sim: TelephonyProvider = { name: "simulation", isSimulation: true, isConfigured: () => true, dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }), placeOutbound: async () => ({ providerCallId: null }) };
    expect(await closeEndedCalls({ store, provider: sim, now: MON_11AM })).toEqual({ checked: 0, closed: 0 });
  });
});

describe("a live call that ended loses Transfer quickly (2026-12-01)", () => {
  it("asks Exotel about calls someone is looking at, at most every 10 s, and closes the ended one", async () => {
    const { refreshIfEnded, forgetLookups } = await import("@/lib/services/stale-calls.service");
    const { canCallbackTransfer } = await import("@/lib/routing/transfer-rules");
    forgetLookups();
    const sec = (n: number) => new Date(MON_11AM.getTime() + n * 1000);
    const statuses: Record<string, ProviderCallStatus | null> = { "CA-live": { status: "in-progress", durationSec: 0, recordingUrl: null, endedAt: null } };
    const t = await setupLive(statuses);
    const call = await t.ringing("CA-live");
    expect(canCallbackTransfer(call)).toBe(true);
    // too new: not asked
    expect(await refreshIfEnded(t.ctx(sec(5)), [call])).toBe(0);
    expect(t.asked).toEqual([]);
    // 30 s in, still talking: asked, left open
    expect(await refreshIfEnded(t.ctx(sec(30)), [call])).toBe(0);
    expect(t.asked).toEqual(["CA-live"]);
    // the caller hangs up; 5 s later: not asked again yet (10 s throttle)
    statuses["CA-live"] = ended("completed", { recordingUrl: "https://recordings.exotel.com/r.mp3" });
    expect(await refreshIfEnded(t.ctx(sec(35)), [call])).toBe(0);
    expect(t.asked).toHaveLength(1);
    // 12 s after the last look: asked, closed, and no longer transferable
    expect(await refreshIfEnded(t.ctx(sec(42)), [call])).toBe(1);
    const after = await t.callOf("CA-live");
    expect(after.ended_at).toBeTruthy();
    expect(canCallbackTransfer(after)).toBe(false);
  });
});
