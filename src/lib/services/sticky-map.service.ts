import type { Store } from "../data/types";
import { badRequest, forbidden } from "../data/types";
import type { Call, Client, Department, DepartmentMember, TeamMember } from "@/types";
import { loadRoutingConfig } from "../routing/department.service";
import { addDays } from "../utils/date";

export interface StickyRow {
  client_id: string | null; client_name: string | null; phone: string;
  department_id: string; department: string; ivr_key: number | null;
  agent_id: string; agent: string; extension: string | null;
  answered_at: string; expires_at: string; call_id: string;
}

/**
 * Who is sticky agent for whom right now (2026-12-02), for the client page, "My sticky clients"
 * and the Team pop-up. Same rule as the IVR (findStickyAgent): per client (or, for an unknown
 * caller, per number) and department, the latest answered INBOUND call answered by a current
 * member of that department, valid for sticky_days after it was answered; an inactive agent
 * means no sticky agent. Filter by `memberId` (whose clients) or `clientId` (one client).
 */
/** `phone`: one unknown caller (no client), by number. */
export async function stickyMap(store: Store, p: { now: Date; simulated: boolean; memberId?: string; clientId?: string; phone?: string; excludeCallId?: string }): Promise<StickyRow[]> {
  const cfg = await loadRoutingConfig(store);
  const since = new Date(p.now.getTime() - cfg.sticky_days * 86_400_000).toISOString();
  const [calls, depts, links, team] = await Promise.all([
    store.list<Call>("calls", {
      eq: { direction: "inbound", is_simulated: p.simulated, ...(p.clientId ? { client_id: p.clientId } : p.phone ? { from_number: p.phone } : {}) },
      notNull: ["answered_agent_id", "answered_at", "department_id"],
      gte: { answered_at: since }, lte: { answered_at: p.now.toISOString() },
      order: { column: "answered_at", ascending: false }, limit: 2000,
    }),
    store.list<Department>("departments", { eq: { kind: "department" } }),
    store.list<DepartmentMember>("department_members"),
    store.list<TeamMember>("team_members"),
  ]);
  const deptOf = new Map(depts.map((d) => [d.id, d]));
  const isMember = new Set(links.map((l) => `${l.department_id}|${l.team_member_id}`));
  const memberOf = new Map(team.map((m) => [m.id, m]));

  const seen = new Set<string>();
  const rows: Omit<StickyRow, "client_name">[] = [];
  for (const c of calls) { // newest first: the first qualifying call per client + department wins
    if (c.id === p.excludeCallId || (p.phone && !p.clientId && c.client_id)) continue;
    const dept = deptOf.get(c.department_id!);
    if (!dept) continue;
    const key = `${c.client_id ?? c.from_number}|${dept.id}`;
    if (seen.has(key) || !isMember.has(`${dept.id}|${c.answered_agent_id}`)) continue;
    seen.add(key);
    const agent = memberOf.get(c.answered_agent_id!);
    if (!agent?.is_active) continue; // like the IVR: the latest member left -> no sticky agent
    if (p.memberId && agent.id !== p.memberId) continue;
    rows.push({
      client_id: c.client_id, phone: c.from_number, department_id: dept.id, department: dept.name, ivr_key: dept.ivr_key,
      agent_id: agent.id, agent: agent.full_name, extension: agent.extension ?? null,
      answered_at: c.answered_at!, expires_at: addDays(new Date(c.answered_at!), cfg.sticky_days).toISOString(), call_id: c.id,
    });
  }
  const ids = [...new Set(rows.map((r) => r.client_id).filter((x): x is string => !!x))];
  const clients = ids.length ? await store.list<Client>("clients", { in: { id: ids } }) : [];
  const nameOf = new Map(clients.map((c) => [c.id, c.name]));
  return rows
    .map((r) => ({ ...r, client_name: r.client_id ? nameOf.get(r.client_id) ?? null : null }))
    .sort((a, b) => (a.client_name ?? a.phone).localeCompare(b.client_name ?? b.phone) || (a.ivr_key ?? 99) - (b.ivr_key ?? 99));
}

const STAFF = ["admin", "manager", "crm_desk"];
/**
 * Which sticky rows a user may ask for (/api/sticky). Clients are visible to everyone; an agent
 * sees only their own sticky clients; admins, managers and the CRM desk see anyone's.
 */
export function stickyFilter(user: { role: string; memberId: string | null }, q: { client?: string; member?: string; mine?: "1"; all?: "1" }): { clientId?: string; memberId?: string } {
  if (q.client) return { clientId: q.client };
  const staff = STAFF.includes(user.role);
  if (q.all) {
    if (!staff) throw forbidden("Only admins, managers and the CRM desk can see everyone's sticky clients");
    return {};
  }
  const memberId = q.mine ? user.memberId : q.member;
  if (!memberId) throw badRequest("Your login is not linked to a team member, so you have no sticky clients");
  if (!staff && memberId !== user.memberId) throw forbidden("You can only see your own sticky clients");
  return { memberId };
}
