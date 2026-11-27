import { MemoryStore } from "@/lib/data/memory.store";
import { SimulationProvider } from "@/lib/telephony/simulation.provider";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { TeamMember } from "@/types";
import type { Store } from "@/lib/data/types";
import { DEFAULT_ROUTING_CONFIG, type Prompts } from "@/lib/constants";

/**
 * Save prompt settings (merged over the defaults), like Settings -> Save does.
 * Routing tests run with Hindi as the main language so they can assert the spec's Hinglish
 * wording; the English-first default has its own tests (exotel-flow "language choice").
 */
export async function setPrompts(store: Store, p: Partial<Prompts> = {}) {
  const value = { ...DEFAULT_ROUTING_CONFIG.prompts, main_language: "hi", language_option: "For English, press 0.", ...p };
  if (await store.get("routing_config", "prompts")) await store.update("routing_config", "prompts", { value });
  else await store.insert("routing_config", { key: "prompts", value });
}

/** Monday 2026-11-02 11:00 IST (inside office hours) */
export const MON_11AM = new Date("2026-11-02T05:30:00Z");
export const at = (base: Date, hours: number) => new Date(base.getTime() + hours * 3600_000);

export async function setup(opts: { defaultLanguage?: boolean } = {}) {
  const store = new MemoryStore();
  if (!opts.defaultLanguage) await setPrompts(store);
  const provider = new SimulationProvider();
  const team = await store.list<TeamMember>("team_members");
  const member = (name: string) => team.find((m) => m.full_name === name)!;
  const ctx = (now: Date): EngineCtx => ({ store, provider, now });
  const client = await store.insert<{ id: string }>("clients", { name: "Rahul Client", status: "active" });
  await store.insert("client_phone_numbers", { client_id: client.id, phone: "+919800000001", label: "mobile", is_primary: true });
  const setStatus = (name: string, status: TeamMember["status"]) => store.update("team_members", member(name).id, { status });
  return { store, provider, member, ctx, client, setStatus, phone: "+919800000001" };
}
