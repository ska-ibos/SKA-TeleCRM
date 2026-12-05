import type { Store } from "../data/types";
import type { Department, DepartmentMember, TeamMember } from "@/types";
import { DEFAULT_ROUTING_CONFIG, upgradePrompts, type RoutingConfig } from "../constants";
import snapshot from "./ivr-snapshot.json";

export async function getDepartmentByKey(store: Store, key: number) {
  const [d] = await store.list<Department>("departments", { eq: { ivr_key: key, is_active: true } });
  return d ?? null;
}

export async function getDepartmentMemberIds(store: Store, departmentId: string) {
  const rows = await store.list<DepartmentMember>("department_members", { eq: { department_id: departmentId } });
  return rows.map((r) => r.team_member_id);
}

export async function isDepartmentMember(store: Store, departmentId: string, memberId: string) {
  return (await store.list("department_members", { eq: { department_id: departmentId, team_member_id: memberId }, limit: 1 })).length > 0;
}

/** CRM desk = active members of the key-1 (crm) department, plus anyone flagged is_crm_desk. Available first. */
export async function getCrmDeskMembers(store: Store): Promise<TeamMember[]> {
  const [crm] = await store.list<Department>("departments", { eq: { kind: "crm" } });
  const ids = new Set(crm ? await getDepartmentMemberIds(store, crm.id) : []);
  const members = (await store.list<TeamMember>("team_members", { eq: { is_active: true } }))
    .filter((m) => ids.has(m.id) || m.is_crm_desk);
  return members.sort((a, b) => Number(b.status === "available") - Number(a.status === "available"));
}

/**
 * Settings cache (2026-12-04): every call step read routing_config, and when the shared database
 * is slow (SKA OS helpdesk load) those reads pushed Exotel steps past their ~5 s limit. Kept 30 s
 * per server instance, live database only (tests change settings mid-call); Settings -> Save
 * clears it (forgetRoutingConfig).
 */
export const CONFIG_TTL_MS = 30_000;
let cached: { at: number; cfg: RoutingConfig } | null = null;
export function forgetRoutingConfig() { cached = null; }
/**
 * The settings without touching the database (for answers under time pressure): this server's
 * cached copy, else the snapshot saved in the app (ivr-snapshot.json, the office's real wording,
 * 2026-12-05), never the built-in defaults alone.
 */
export function peekRoutingConfig(): RoutingConfig {
  if (cached) return structuredClone(cached.cfg);
  const cfg = structuredClone(DEFAULT_ROUTING_CONFIG) as RoutingConfig;
  cfg.prompts = { ...cfg.prompts, ...(snapshot.prompts as Partial<RoutingConfig["prompts"]>) };
  cfg.office_hours = { ...cfg.office_hours, ...(snapshot.office_hours as Partial<RoutingConfig["office_hours"]>) };
  cfg.hold_queue = { ...cfg.hold_queue, ...(snapshot.hold_queue as Partial<RoutingConfig["hold_queue"]>) };
  return cfg;
}

export async function loadRoutingConfig(store: Store): Promise<RoutingConfig> {
  const live = store.capabilities?.mode === "supabase";
  if (live && cached && Date.now() - cached.at < CONFIG_TTL_MS) return structuredClone(cached.cfg);
  const cfg = await readRoutingConfig(store);
  if (live) cached = { at: Date.now(), cfg: structuredClone(cfg) };
  return cfg;
}

async function readRoutingConfig(store: Store): Promise<RoutingConfig> {
  const rows = await store.list<{ key: string; value: unknown }>("routing_config");
  const cfg = structuredClone(DEFAULT_ROUTING_CONFIG) as Record<string, unknown>;
  for (const r of rows) {
    const v = typeof r.value === "string" ? safeParse(r.value) : r.value;
    if (!(r.key in cfg) || v == null) continue;
    // object settings (prompts, office hours) are merged over the defaults, so a value saved
    // before a new field existed (e.g. prompts.connecting) still gets that field's default
    const def = cfg[r.key];
    cfg[r.key] = def && typeof def === "object" && !Array.isArray(def) && typeof v === "object" && !Array.isArray(v)
      ? { ...def, ...(v as object) } : v;
  }
  // after-hours messages saved with the hours typed in follow Settings -> Office hours from now on
  cfg.prompts = upgradePrompts(cfg.prompts as RoutingConfig["prompts"]);
  return cfg as RoutingConfig;
}
const safeParse = (s: string) => { try { return JSON.parse(s); } catch { return s; } };
