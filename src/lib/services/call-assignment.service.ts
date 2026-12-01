import type { Store } from "../data/types";
import { badRequest, forbidden, isConflict, notFound } from "../data/types";
import type { Call, CallAssignment, Client, Note, SessionUser, TeamMember } from "@/types";
import type { Recording } from "./call.service";
import { callerCalls, outsideNumber } from "./caller-history.service";
import { canOpenCall, forgetScopes, type Scope } from "./access.service";
import { audit } from "./audit.service";

/**
 * Assign a call to a colleague (2026-11-30). Anyone who may open a call can hand it to a
 * colleague with a note ("please call them back about the GST notice"). The assignee may then
 * open the call, hear its recording and read its transcript (see `shared` in access.service.ts),
 * and finds it under Assigned calls until they mark it done.
 */
const STAFF = ["admin", "crm_desk", "manager"];

export async function assignCall(store: Store, user: SessionUser, scope: Scope, input: { call_id: string; assigned_to: string; note: string | null }) {
  const call = await store.get<Call>("calls", input.call_id);
  if (!call || !canOpenCall(scope, call)) throw notFound("Call");
  const to = await store.get<TeamMember>("team_members", input.assigned_to);
  if (!to || !to.is_active) throw badRequest("Choose an active team member", { assigned_to: "Not an active team member" });
  if (to.id === user.memberId) throw badRequest("You can't assign a call to yourself", { assigned_to: "Choose someone else" });
  const open = await store.list<CallAssignment>("call_assignments", { eq: { call_id: call.id, assigned_to: to.id, status: "open" }, limit: 1 });
  if (open.length) throw badRequest(`This call is already assigned to ${to.full_name} and still open`, { assigned_to: "Already assigned (open)" });
  let row: CallAssignment;
  try {
    row = await store.insert<CallAssignment>("call_assignments", {
      call_id: call.id, assigned_to: to.id, assigned_by: user.memberId, note: input.note, status: "open",
    });
  } catch (e) {
    // one open assignment per call and person (unique index)
    if (isConflict(e)) throw badRequest(`This call is already assigned to ${to.full_name} and still open`, { assigned_to: "Already assigned (open)" });
    throw e;
  }
  await audit(store, user.memberId, "assign_call", "call", call.id, { to: to.id, assignment_id: row.id });
  forgetScopes(); // the colleague may open it straight away
  return row;
}

export async function updateAssignment(store: Store, user: SessionUser, input: { id: string; status: "open" | "done" }) {
  const a = await store.get<CallAssignment>("call_assignments", input.id);
  if (!a) throw notFound("Assignment");
  const mayChange = STAFF.includes(user.role) || (!!user.memberId && (a.assigned_to === user.memberId || a.assigned_by === user.memberId));
  if (!mayChange) throw forbidden("Only the person it is assigned to, who assigned it, or a manager can change it");
  if (a.status === input.status) return a;
  const now = new Date().toISOString();
  // the assigner is told when it is done (2026-12-01), unless they marked it done themselves
  const row = await store.update<CallAssignment>("call_assignments", a.id, {
    status: input.status, done_at: input.status === "done" ? now : null,
    done_seen_at: input.status === "done" && !!a.assigned_by && a.assigned_by === user.memberId ? now : null,
  });
  await audit(store, user.memberId, input.status === "done" ? "assignment_done" : "assignment_reopened", "call", a.call_id, { assignment_id: a.id });
  return row;
}

/** Calls shared with this member by an assignment (open or done): they may open and hear them. */
export async function assignedCallIds(store: Store, memberId: string): Promise<string[]> {
  return (await store.list<CallAssignment>("call_assignments", { eq: { assigned_to: memberId }, limit: 5000 })).map((a) => a.call_id);
}

async function names(store: Store) {
  const team = await store.list<TeamMember>("team_members");
  return (id: string | null) => (id ? team.find((m) => m.id === id)?.full_name ?? null : null);
}

/** The assignments of one call, newest first, with names (call page). */
export async function assignmentsForCall(store: Store, callId: string) {
  const [rows, n] = await Promise.all([store.list<CallAssignment>("call_assignments", { eq: { call_id: callId } }), names(store)]);
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((a) => ({ ...a, assigned_to_name: n(a.assigned_to), assigned_by_name: n(a.assigned_by) }));
}

/**
 * The Assigned calls list. `box`: to_me (default), by_me, or all (admins, CRM desk, managers).
 * Each row carries a short summary of its call, so the list needs no second request.
 */
export async function listAssignments(store: Store, user: SessionUser, f: { box?: "to_me" | "by_me" | "all"; status?: "open" | "done"; unseen?: boolean } = {}) {
  const box = f.box ?? "to_me";
  if (box === "all" && !STAFF.includes(user.role)) throw forbidden("Only admins, the CRM desk and managers can see all assignments");
  if (box !== "all" && !user.memberId) return [];
  const eq: Record<string, unknown> = {};
  if (box === "to_me") eq.assigned_to = user.memberId;
  if (box === "by_me") eq.assigned_by = user.memberId;
  if (f.status) eq.status = f.status;
  if (f.unseen) { eq.status = "done"; eq.done_seen_at = null; } // completed, notice not seen yet
  const rows = (await store.list<CallAssignment>("call_assignments", { eq, limit: 500 })).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!rows.length) return [];
  const [calls, clients, n] = await Promise.all([
    store.list<Call>("calls", { in: { id: [...new Set(rows.map((r) => r.call_id))] } }),
    store.list<Client>("clients"),
    names(store),
  ]);
  // the caller's records shared with the assignee (2026-12-01): their calls with this client / number
  const history = await callerCalls(store, calls);
  const recs = history.length ? await store.list<{ call_id: string; transcript_status?: string | null }>("recordings", { in: { call_id: history.map((h) => h.id) } }) : [];
  const sameCaller = (c: Call) => history.filter((h) => (c.client_id && h.client_id === c.client_id) || outsideNumber(h) === outsideNumber(c));
  return rows.map((a) => {
    const c = calls.find((x) => x.id === a.call_id);
    const r = recs.filter((x) => x.call_id === a.call_id);
    const mine = c ? sameCaller(c) : [];
    const mineRecs = recs.filter((x) => mine.some((h) => h.id === x.call_id));
    return {
      ...a, assigned_to_name: n(a.assigned_to), assigned_by_name: n(a.assigned_by),
      call: c ? {
        id: c.id, direction: c.direction, status: c.status, started_at: c.started_at, duration_sec: c.duration_sec ?? null,
        number: c.direction === "inbound" ? c.from_number : c.to_number,
        client_name: clients.find((x) => x.id === c.client_id)?.name ?? null,
        agent_name: n(c.answered_agent_id ?? c.routed_agent_id ?? c.initiated_by),
        recordings: r.length, transcripts: r.filter((x) => x.transcript_status === "done").length,
        /** the caller's records shared with the assignee: calls, recordings, transcripts (2026-12-01) */
        history_calls: mine.length, history_recordings: mineRecs.length,
        history_transcripts: mineRecs.filter((x) => x.transcript_status === "done").length,
      } : null,
    };
  });
}

/**
 * The assigner saw the "completed" notice (2026-12-01). Only their own completed assignments are
 * marked; other ids are ignored. Returns how many were marked.
 */
export async function markAssignmentsSeen(store: Store, user: SessionUser, ids: string[]) {
  if (!user.memberId || !ids.length) return { marked: 0 };
  const rows = await store.list<CallAssignment>("call_assignments", { in: { id: ids }, eq: { assigned_by: user.memberId, status: "done" } });
  const now = new Date().toISOString();
  let marked = 0;
  for (const r of rows) if (!r.done_seen_at) { await store.update("call_assignments", r.id, { done_seen_at: now }); marked++; }
  return { marked };
}

/**
 * The caller's records for one assignment (2026-12-01): every call with the same client or
 * number, newest first (at most 30), each with its recordings and transcripts, plus the notes on
 * the client and on those calls. For the assignee, whoever assigned it, and staff.
 */
export async function assignmentRecords(store: Store, user: SessionUser, assignmentId: string) {
  const a = await store.get<CallAssignment>("call_assignments", assignmentId);
  if (!a) throw notFound("Assignment");
  const mayRead = STAFF.includes(user.role) || (!!user.memberId && (a.assigned_to === user.memberId || a.assigned_by === user.memberId));
  if (!mayRead) throw notFound("Assignment");
  const call = await store.get<Call>("calls", a.call_id);
  if (!call) throw notFound("Call");
  const all = await callerCalls(store, [call]);
  const calls = (all.some((c) => c.id === call.id) ? all : [call, ...all]).slice(0, 30);
  const ids = calls.map((c) => c.id);
  const [recs, callNotes, clientNotes, client, n] = await Promise.all([
    store.list<Recording>("recordings", { in: { call_id: ids }, order: { column: "created_at" } }),
    store.list<Note>("notes", { in: { call_id: ids } }),
    call.client_id ? store.list<Note>("notes", { eq: { client_id: call.client_id } }) : Promise.resolve([] as Note[]),
    call.client_id ? store.get<Client>("clients", call.client_id) : Promise.resolve(null),
    names(store),
  ]);
  const notes = [...new Map([...callNotes, ...clientNotes].map((x) => [x.id, x])).values()]
    .sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, 50)
    .map((x) => ({ id: x.id, body: x.body, created_at: x.created_at, call_id: x.call_id, author_name: n(x.author_id) }));
  return {
    client: client ? { id: client.id, name: client.name } : null,
    number: outsideNumber(call),
    calls: calls.map((c) => ({
      id: c.id, direction: c.direction, status: c.status, started_at: c.started_at, duration_sec: c.duration_sec ?? null,
      agent_name: n(c.answered_agent_id ?? c.routed_agent_id ?? c.initiated_by), department_id: c.department_id,
      route_reason: c.route_reason ?? null, assigned: c.id === call.id,
      recordings: recs.filter((r) => r.call_id === c.id).map((r) => ({
        id: r.id, kind: r.kind, created_at: r.created_at,
        transcript: r.transcript ?? null, transcript_en: r.transcript_en ?? null, transcript_language: r.transcript_language ?? null,
        transcript_status: r.transcript_status ?? null, transcript_error: r.transcript_error ?? null, transcript_on_drive: Boolean(r.transcript_drive_path),
      })),
    })),
    notes,
  };
}
