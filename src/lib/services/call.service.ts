import type { Store } from "../data/types";
import { notFound } from "../data/types";
import type { Call, CallSession, CallTransfer, Client, Department, Note, SessionUser, TeamMember } from "@/types";
import { canHearRecording, canOpenCall, canSeeCall, type Scope } from "./access.service";
import { transcriptsEnabled } from "../transcription/groq";
import { getProvider } from "../telephony/provider.factory";
import { assignmentsForCall } from "./call-assignment.service";

export interface CallFilters { status?: string; direction?: string; agentId?: string; departmentId?: string; from?: string; to?: string; q?: string; limit?: number }

export async function enrichCalls(store: Store, calls: Call[]) {
  const [team, clients, depts, transfers] = await Promise.all([
    store.list<TeamMember>("team_members"), store.list<Client>("clients"), store.list<Department>("departments"),
    calls.length ? store.list<CallTransfer>("call_transfers", { order: { column: "created_at" }, limit: 5000 }) : Promise.resolve([] as CallTransfer[]),
  ]);
  // the answered transfer of each call: who handed it to whom (2026-11-30)
  const handedOver = new Map(transfers.filter((t) => t.status === "answered").map((t) => [t.call_id, t]));
  const parties = new Map<string, string[]>();
  for (const t of transfers) {
    for (const id of [t.call_id, t.callback_call_id]) {
      if (!id) continue;
      parties.set(id, [...(parties.get(id) ?? []), ...[t.from_member_id, t.to_member_id].filter((x): x is string => !!x)]);
    }
  }
  const n = (id: string | null) => team.find((m) => m.id === id)?.full_name ?? null;
  const ext = (id: string | null) => team.find((m) => m.id === id)?.extension ?? null;
  return calls.map((c) => ({
    ...c,
    client_name: clients.find((x) => x.id === c.client_id)?.name ?? null,
    department_name: depts.find((d) => d.id === c.department_id)?.name ?? null,
    agent_name: n(c.answered_agent_id ?? c.routed_agent_id),
    agent_extension: ext(c.answered_agent_id ?? c.routed_agent_id),
    initiated_by_name: n(c.initiated_by),
    initiated_by_extension: ext(c.initiated_by),
    /** Set when the call was transferred: the agent who handed it over. */
    transferred_from_name: n(handedOver.get(c.id)?.from_member_id ?? null),
    /** Everyone who handed over or took over this call (for the agent filter). */
    transfer_member_ids: parties.get(c.id) ?? [],
  }));
}
export type EnrichedCall = Awaited<ReturnType<typeof enrichCalls>>[number];

export async function listCalls(store: Store, f: CallFilters = {}, scope: Scope = { all: true }) {
  const eq: Record<string, unknown> = {};
  if (f.status) eq.status = f.status;
  if (f.direction) eq.direction = f.direction;
  if (f.departmentId) eq.department_id = f.departmentId;
  const calls = await store.list<Call>("calls", {
    eq, gte: f.from ? { started_at: f.from } : undefined, lte: f.to ? { started_at: f.to } : undefined,
    order: { column: "started_at", ascending: false }, limit: Math.min(f.limit ?? 500, 2000),
  });
  let rows = await enrichCalls(store, scope.all ? calls : calls.filter((c) => canSeeCall(scope, c)));
  if (f.agentId) rows = rows.filter((c) => [c.answered_agent_id, c.routed_agent_id, c.initiated_by, ...c.transfer_member_ids].includes(f.agentId!));
  if (f.q) {
    const q = f.q.toLowerCase();
    rows = rows.filter((c) => [c.from_number, c.to_number, c.client_name, c.agent_name].some((v) => v?.toLowerCase().includes(q)));
  }
  return rows;
}

export interface Recording {
  id: string; call_id: string; kind: "call" | "voicemail"; duration_sec: number | null; storage_path: string | null; provider_url: string | null; created_at: string;
  /** Transcript (migration 20261127000003, see docs/call-transcripts.md). */
  transcript?: string | null; transcript_en?: string | null; transcript_language?: string | null;
  transcript_status?: "working" | "done" | "failed" | null; transcript_error?: string | null; transcript_attempts?: number;
  transcript_updated_at?: string | null; transcript_drive_path?: string | null;
}

/** Call page. Recordings are listed only for people allowed to hear them (never their URLs - see /api/recordings). */
export async function getCallDetail(store: Store, id: string, opts: { scope?: Scope; user?: SessionUser } = {}) {
  const scope = opts.scope ?? { all: true };
  const call = await store.get<Call>("calls", id);
  if (!call || !canOpenCall(scope, call)) throw notFound("Call");
  const [[enriched], [session], transfers, notes, team] = await Promise.all([
    enrichCalls(store, [call]),
    store.list<CallSession>("call_sessions", { eq: { call_id: id } }),
    store.list<CallTransfer>("call_transfers", { eq: { call_id: id }, order: { column: "created_at" } }),
    store.list<Note>("notes", { eq: { call_id: id }, order: { column: "created_at", ascending: false } }),
    store.list<TeamMember>("team_members"),
  ]);
  const n = (mid: string | null) => team.find((m) => m.id === mid)?.full_name ?? null;
  const ext = (mid: string | null) => team.find((m) => m.id === mid)?.extension ?? null;
  const hear = opts.user ? canHearRecording(opts.user, scope, call) : false;
  const recordings = hear ? await store.list<Recording>("recordings", { eq: { call_id: id }, order: { column: "created_at" } }) : [];
  return {
    call: enriched, session: session ?? null,
    recordings: recordings.map((r) => ({
      id: r.id, kind: r.kind, duration_sec: r.duration_sec, created_at: r.created_at, archived: Boolean(r.storage_path),
      // transcripts follow the recording's access rule: only people who may hear it may read it
      transcript: r.transcript ?? null, transcript_en: r.transcript_en ?? null, transcript_language: r.transcript_language ?? null,
      transcript_status: r.transcript_status ?? null, transcript_error: r.transcript_error ?? null,
      transcript_on_drive: Boolean(r.transcript_drive_path),
    })),
    /** Whether the server can make transcripts (GROQ_API_KEY set). */
    transcripts: transcriptsEnabled(),
    /** Transfers ring the client first with "connecting you to <colleague>" (EXOTEL_FLOW_ID set). */
    clientFirstTransfers: getProvider().clientFirstTransfers?.() ?? false,
    /** Who this call was assigned to, with the note (2026-11-30). */
    assignments: await assignmentsForCall(store, id).catch(() => []),
    /** A live inbound call is transferred on the same call (EXOTEL_SAME_CALL_TRANSFER=on). */
    sameCallTransfers: !call.is_simulated && call.direction === "inbound" && !!session && (getProvider().sameCallTransfers?.() ?? false),
    transfers: transfers.map((t) => ({ ...t, from_name: n(t.from_member_id), to_name: n(t.to_member_id), to_extension: ext(t.to_member_id) })),
    notes: notes.map((x) => ({ ...x, author_name: n(x.author_id) })),
  };
}

/** Live calls (IVR / ringing / connected) for the incoming queue & screen-pop. */
export async function liveCalls(store: Store, scope: Scope = { all: true }) {
  const calls = (await store.list<Call>("calls", {
    in: { status: ["ringing", "in_ivr", "queued", "connecting", "answered"] },
    order: { column: "started_at", ascending: false }, limit: 100,
  })).filter((c) => !c.ended_at && canSeeCall(scope, c));
  const sessions = calls.length ? await store.list<CallSession>("call_sessions", { in: { call_id: calls.map((c) => c.id) } }) : [];
  const rows = await enrichCalls(store, calls);
  // when the current ring started: the session changes each time an agent is rung (2026-11-30).
  // The pop-up rings only for a short while after it, so a call whose end Exotel never
  // reported no longer rings forever.
  return rows.map((c) => {
    const s = sessions.find((x) => x.call_id === c.id);
    return { ...c, ringing_since: s && (s.state === "dialing") ? s.updated_at : c.started_at };
  });
}
