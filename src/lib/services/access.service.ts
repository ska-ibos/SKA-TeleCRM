import type { Store } from "../data/types";
import type { Call, CallAssignment, CallTransfer, DepartmentMember, SessionUser } from "@/types";
import { callerCalls } from "./caller-history.service";

/**
 * Who sees what (spec v1.1 §3, enforced in the API before any data leaves the server):
 *  - admin, CRM desk: everything;
 *  - manager: their own calls and clients + every call in the departments they belong to;
 *  - agent: their own calls (answered, rung or placed) in the call lists, plus every call they
 *    transferred or were transferred (2026-11-30: a transfer moves the call to the colleague,
 *    and the agent who handed it over lost it from their history), and every call assigned to
 *    them (2026-11-30, Assigned calls) - with its recording and transcript.
 * Every signed-in user can view every client (decision 2026-11-19: agents look clients up
 * before calling). A client page shows the client's whole history, and its calls can be
 * opened from there; recordings stay restricted (canHearRecording).
 */
export type Scope =
  | { all: true }
  | { all: false; memberId: string | null; departments: Set<string>; manager: boolean; transferred?: Set<string> };

/**
 * What a member may see is worked out from several tables (5+ round trips for an agent), and
 * every API request needs it. Kept for SCOPE_TTL_MS per member (2026-12-01, speed); assigning a
 * call clears it (forgetScopes) so the colleague sees the call at once.
 */
export const SCOPE_TTL_MS = 15_000;
const scopes = new Map<string, { at: number; scope: Promise<Scope> }>();
export function forgetScopes() { scopes.clear(); }

export async function scopeFor(store: Store, user: SessionUser): Promise<Scope> {
  if (user.role === "admin" || user.role === "crm_desk") return { all: true };
  const key = `${store.capabilities.mode}:${user.role}:${user.memberId ?? "-"}`;
  const hit = scopes.get(key);
  // only the real database is cached: tests use a fresh in-memory store each time
  if (hit && store.capabilities.mode === "supabase" && Date.now() - hit.at < SCOPE_TTL_MS) return hit.scope;
  const scope = computeScope(store, user);
  if (store.capabilities.mode === "supabase") {
    scopes.set(key, { at: Date.now(), scope });
    scope.catch(() => scopes.delete(key));
  }
  return scope;
}

async function computeScope(store: Store, user: SessionUser): Promise<Scope> {
  const me = user.memberId;
  const manager = user.role === "manager";
  const departments = new Set(manager && me
    ? (await store.list<DepartmentMember>("department_members", { eq: { team_member_id: me } })).map((d) => d.department_id)
    : []);
  return { all: false, memberId: me, departments, manager, transferred: me ? await transferredCalls(store, me) : new Set() };
}

/** Calls this member handed over or took over (transfers), plus calls assigned to them. */
async function transferredCalls(store: Store, memberId: string): Promise<Set<string>> {
  const [moved, assigned] = await Promise.all([
    handedCalls(store, memberId),
    store.list<CallAssignment>("call_assignments", { eq: { assigned_to: memberId }, limit: 5000 }).catch(() => [] as CallAssignment[]),
  ]);
  for (const a of assigned) moved.add(a.call_id);
  // 2026-12-01: an assigned call shares the caller's records - their other calls with this
  // client or number, with recordings and transcripts - so the colleague can follow up
  if (assigned.length) {
    const calls = await store.list<Call>("calls", { in: { id: [...new Set(assigned.map((a) => a.call_id))] } }).catch(() => [] as Call[]);
    for (const c of await callerCalls(store, calls).catch(() => [] as Call[])) moved.add(c.id);
  }
  return moved;
}

/** Calls this member handed over or took over: the transferred call and its call-back call. */
async function handedCalls(store: Store, memberId: string): Promise<Set<string>> {
  const [from, to] = await Promise.all([
    store.list<CallTransfer>("call_transfers", { eq: { from_member_id: memberId }, limit: 2000 }),
    store.list<CallTransfer>("call_transfers", { eq: { to_member_id: memberId }, limit: 2000 }),
  ]);
  return new Set([...from, ...to].flatMap((t) => [t.call_id, t.callback_call_id].filter((x): x is string => !!x)));
}

type CallRef = Pick<Call, "answered_agent_id" | "routed_agent_id" | "initiated_by" | "department_id"> & { id?: string };
const tookPart = (scope: Scope, call: CallRef) => !scope.all && !!call.id && !!scope.transferred?.has(call.id);

export function canSeeCall(scope: Scope, call: CallRef): boolean {
  if (scope.all) return true;
  const me = scope.memberId;
  if (me && (call.answered_agent_id === me || call.routed_agent_id === me || call.initiated_by === me)) return true;
  if (tookPart(scope, call)) return true;
  return scope.manager && call.department_id != null && scope.departments.has(call.department_id);
}

/** All clients are visible to every signed-in user (see above). */
export const canSeeClient = (_scope: Scope, clientId: string | null | undefined) => clientId != null;

/** Opening one call: your own / your departments' calls, or any call of a client (clients are visible to all). */
export const canOpenCall = (scope: Scope, call: Parameters<typeof canSeeCall>[1] & { client_id: string | null }) =>
  canSeeCall(scope, call) || canSeeClient(scope, call.client_id);

/**
 * Recordings (spec §8.7, §13): admins; managers for the calls they can see (their departments);
 * otherwise only the person who handled the call. The CRM desk hears the calls it handled.
 */
export function canHearRecording(user: SessionUser, scope: Scope, call: CallRef): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return canSeeCall(scope, call);
  const me = user.memberId;
  // both agents of a transfer took part in the call, so both may hear it
  return Boolean(me && (call.answered_agent_id === me || call.routed_agent_id === me || call.initiated_by === me)) || tookPart(scope, call);
}
