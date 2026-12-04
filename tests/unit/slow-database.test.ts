import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory.store";
import { CONFIG_TTL_MS, forgetRoutingConfig, loadRoutingConfig } from "@/lib/routing/department.service";
import type { Store } from "@/lib/data/types";

/** A live-database store whose reads are counted (2026-12-04, slow shared database). */
function liveStore() {
  const store = new MemoryStore();
  let reads = 0;
  const list = store.list.bind(store);
  const wrapped = Object.assign(Object.create(Object.getPrototypeOf(store)), store, {
    capabilities: { ...store.capabilities, mode: "supabase" },
    list: (async (table: string, q?: unknown) => { if (table === "routing_config") reads++; return list(table as never, q as never); }) as Store["list"],
  }) as Store;
  return { store: wrapped, raw: store, reads: () => reads };
}

describe("routing settings cache (slow shared database)", () => {
  it("reads the settings once per 30 s on the live database, and again after Settings -> Save", async () => {
    forgetRoutingConfig();
    const t = liveStore();
    await loadRoutingConfig(t.store);
    await loadRoutingConfig(t.store);
    await loadRoutingConfig(t.store);
    expect(t.reads()).toBe(1);
    forgetRoutingConfig(); // what Settings -> Save does
    await loadRoutingConfig(t.store);
    expect(t.reads()).toBe(2);
    expect(CONFIG_TTL_MS).toBe(30_000);
  });

  it("callers get their own copy (changing it does not change the cache)", async () => {
    forgetRoutingConfig();
    const t = liveStore();
    const a = await loadRoutingConfig(t.store);
    a.sticky_days = 99;
    expect((await loadRoutingConfig(t.store)).sticky_days).not.toBe(99);
  });

  it("tests and the demo (memory store) always read fresh settings", async () => {
    forgetRoutingConfig();
    const store = new MemoryStore();
    expect((await loadRoutingConfig(store)).sticky_days).not.toBe(5);
    await store.insert("routing_config", { key: "sticky_days", value: 5 });
    expect((await loadRoutingConfig(store)).sticky_days).toBe(5);
  });
});

describe("first step answered early (START_BUDGET_MS)", () => {
  it("the menu works when the Gather arrives before the first step finished, and the late first step adds no second call", async () => {
    const Flow = await import("@/lib/telephony/exotel.flow");
    const { setPrompts, MON_11AM } = await import("../helpers");
    const store = new MemoryStore();
    await setPrompts(store);
    const provider = { name: "exotel", isSimulation: false, isConfigured: () => true, dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }), placeOutbound: async () => ({ providerCallId: "x" }) };
    const ctx = { store, provider, now: MON_11AM } as never;
    const q = { CallSid: "CA-slow", CallFrom: "09909022001", CallTo: "09513886363" };
    // Exotel already got "menu" and asks the Gather first
    const g = await Flow.gather(ctx, q);
    expect(g.gather_prompt.text).toMatch(/swagat/);
    // the slow first step finishes afterwards
    expect((await Flow.start(ctx, q)).select).toBe("menu");
    expect(await store.list("calls", { eq: { provider_call_id: "CA-slow" } })).toHaveLength(1);
  });
});

describe("menu answered without the database (fallbackGather)", () => {
  it("is the full menu as text from the cached settings, with extensions allowed", async () => {
    const Flow = await import("@/lib/telephony/exotel.flow");
    forgetRoutingConfig();
    const g = Flow.fallbackGather();
    expect(g.gather_prompt.text).toMatch(/Welcome to Single Key Advisory/);
    expect(g.gather_prompt.text).toContain("F A 360"); // short forms still spelled out
    expect(g).toMatchObject({ max_input_digits: 7, finish_on_key: "#" });
  });
});
