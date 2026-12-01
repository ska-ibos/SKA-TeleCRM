import type { Store } from "../data/types";
import type { Call } from "@/types";

/**
 * The caller's other calls (2026-12-01): every call with the same client, or - for a caller not
 * linked to a client - the same outside number. Used to share a caller's records with the
 * colleague a call is assigned to (assigned calls are often missed calls with no recording of
 * their own; what helps is the caller's earlier calls, recordings and transcripts).
 */
export const outsideNumber = (c: Pick<Call, "direction" | "from_number" | "to_number">) => (c.direction === "inbound" ? c.from_number : c.to_number);

export async function callerCalls(store: Store, calls: Pick<Call, "id" | "client_id" | "direction" | "from_number" | "to_number">[], limit = 500): Promise<Call[]> {
  if (!calls.length) return [];
  const clientIds = [...new Set(calls.map((c) => c.client_id).filter((x): x is string => !!x))];
  const numbers = [...new Set(calls.map(outsideNumber).filter(Boolean))];
  const [byClient, byFrom, byTo] = await Promise.all([
    clientIds.length ? store.list<Call>("calls", { in: { client_id: clientIds }, order: { column: "started_at", ascending: false }, limit }) : [],
    numbers.length ? store.list<Call>("calls", { in: { from_number: numbers }, eq: { direction: "inbound" }, order: { column: "started_at", ascending: false }, limit }) : [],
    numbers.length ? store.list<Call>("calls", { in: { to_number: numbers }, eq: { direction: "outbound" }, order: { column: "started_at", ascending: false }, limit }) : [],
  ]);
  const seen = new Map<string, Call>();
  for (const c of [...byClient, ...byFrom, ...byTo]) seen.set(c.id, c);
  return [...seen.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
}
