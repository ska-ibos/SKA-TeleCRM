import { describe, expect, it, vi } from "vitest";

/** A fake Supabase client: every chain resolves to fixed rows and is counted (2026-12-04). */
let requests = 0;
const rows = [{ id: "m1", full_name: "Sakshi" }, { id: "m2", full_name: "Rupal" }];
function chain(): unknown {
  const c: Record<string, unknown> = {};
  for (const f of ["select", "eq", "is", "in", "not", "gte", "lte", "or", "order", "update", "insert", "delete"]) c[f] = () => chain();
  c.range = () => { requests++; return Promise.resolve({ data: rows, error: null }); };
  c.maybeSingle = () => { requests++; return Promise.resolve({ data: rows[0], error: null }); };
  c.single = () => { requests++; return Promise.resolve({ data: rows[0], error: null }); };
  return c;
}
vi.mock("@/lib/supabase/server", () => ({ createAdminClient: () => ({ from: () => chain(), rpc: () => Promise.resolve({ data: [], error: null }) }) }));
vi.mock("@/lib/data/tenant", () => ({ getTenantId: async () => "t1" }));

describe("reference tables cached per server (slow shared Supabase API)", () => {
  it("team members are read once per 20 s, by list or by id, and a change clears them", async () => {
    const { SupabaseStore, forgetRefCache } = await import("@/lib/data/supabase.store");
    forgetRefCache();
    const store = new SupabaseStore();
    requests = 0;
    await store.list("team_members");
    await store.list("team_members");
    expect(await store.get<{ full_name: string }>("team_members", "m2")).toMatchObject({ full_name: "Rupal" });
    expect(requests).toBe(1); // one request for all three reads
    await store.update("team_members", "m1", { status: "busy" });
    const before = requests;
    await store.list("team_members");
    expect(requests).toBe(before + 1); // read again after the change
  });

  it("calls and sessions are never cached", async () => {
    const { SupabaseStore } = await import("@/lib/data/supabase.store");
    const store = new SupabaseStore();
    requests = 0;
    await store.list("calls");
    await store.list("calls");
    expect(requests).toBe(2);
  });
});
