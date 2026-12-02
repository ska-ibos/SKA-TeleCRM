import type { Store } from "../data/types";
import type { Call, TeamMember } from "@/types";

export interface LastContact { agent: TeamMember; callId: string; at: string }

/**
 * The person the caller last had a conversation with (2026-12-02): the latest ANSWERED call
 * with this client / number in either direction, inbound (the agent who answered) or outbound
 * (the agent who placed it), within `days`. Used to offer "You last spoke with Harsh, press 1"
 * before the menu. Simulated and real calls never mix. Inactive agents are never offered.
 */
export async function findLastContact(
  store: Store,
  p: { clientId: string | null; phone: string; now: Date; days: number; simulated: boolean; excludeCallId?: string },
): Promise<LastContact | null> {
  const window = { gte: { answered_at: new Date(p.now.getTime() - p.days * 86_400_000).toISOString() }, lte: { answered_at: p.now.toISOString() } };
  const q = (eq: Record<string, unknown>, who: "answered_agent_id" | "initiated_by") => store.list<Call>("calls", {
    eq: { ...eq, is_simulated: p.simulated }, notNull: [who, "answered_at"], ...window,
    order: { column: "answered_at", ascending: false }, limit: 3,
  });
  const lists = await Promise.all([
    q({ direction: "inbound", from_number: p.phone }, "answered_agent_id"),
    q({ direction: "outbound", to_number: p.phone }, "initiated_by"),
    ...(p.clientId ? [
      q({ direction: "inbound", client_id: p.clientId }, "answered_agent_id"),
      q({ direction: "outbound", client_id: p.clientId }, "initiated_by"),
    ] : []),
  ]);
  const calls = lists.flat().filter((c) => c.id !== p.excludeCallId)
    .sort((a, b) => (a.answered_at! < b.answered_at! ? 1 : -1));
  for (const c of calls.slice(0, 5)) {
    const id = c.direction === "inbound" ? c.answered_agent_id : c.initiated_by;
    const agent = id ? await store.get<TeamMember>("team_members", id) : null;
    if (agent?.is_active) return { agent, callId: c.id, at: c.answered_at! };
  }
  return null;
}
