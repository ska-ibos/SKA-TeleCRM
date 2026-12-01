/**
 * Read-only timing of the main TeleCRM queries against the configured database (2026-12-01).
 * Run: npx tsx --env-file=.env scripts/perf-probe.ts
 * Prints milliseconds only; no data, no secrets.
 */
import { getStore } from "@/lib/data/store";
import { listCalls, liveCalls } from "@/lib/services/call.service";
import { scopeFor } from "@/lib/services/access.service";
import { listClients } from "@/lib/services/client.service";
import { listAssignments } from "@/lib/services/call-assignment.service";
import type { SessionUser, TeamMember } from "@/types";

async function time<T>(label: string, fn: () => Promise<T>) {
  const t = performance.now();
  const r = await fn();
  console.log(`${label.padEnd(38)} ${Math.round(performance.now() - t).toString().padStart(6)} ms${Array.isArray(r) ? `  (${r.length} rows)` : ""}`);
  return r;
}

(async () => {
  const store = await time("getStore + tenant", () => getStore());
  const team = await time("team_members", () => store.list<TeamMember>("team_members"));
  const agent = team.find((m) => m.role === "agent" && m.is_active)!;
  const user: SessionUser = { id: agent.id, name: agent.full_name, email: null, role: "agent", memberId: agent.id, mode: "supabase" };
  const admin: SessionUser = { ...user, role: "admin" };
  const scope = await time("scopeFor(agent)", () => scopeFor(store, user));
  await time("scopeFor(agent) again", () => scopeFor(store, user));
  await time("liveCalls(all)", () => liveCalls(store));
  await time("listCalls(today, all)", () => listCalls(store, { from: new Date(Date.now() - 86400_000).toISOString(), limit: 500 }));
  await time("listCalls(500, agent scope)", () => listCalls(store, { limit: 500 }, scope));
  await time("listClients()", () => listClients(store, {}));
  await time("listAssignments(admin, all)", () => listAssignments(store, admin, { box: "all" }));
  await time("reminders pending", () => store.list("reminders", { eq: { status: "pending" } }));
})().catch((e) => { console.error((e as Error).message); process.exit(1); });
