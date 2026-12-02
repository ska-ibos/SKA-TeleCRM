import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { findStickyAgent } from "@/lib/routing/sticky-agent.service";
import { stickyFilter, stickyMap } from "@/lib/services/sticky-map.service";
import { stickyQuerySchema } from "@/lib/validations";
import { DEFAULT_ROUTING_CONFIG } from "@/lib/constants";
import { at, MON_11AM, setup } from "../helpers";
import type { Department } from "@/types";

/** A GST (key 6) call answered by the CRM desk, then transferred to `agent`: that seeds the sticky agent. */
async function seed(t: Awaited<ReturnType<typeof setup>>, agent: string, now = MON_11AM, from = t.phone) {
  const s = await E.startInbound(t.ctx(now), { from });
  let r = await E.handleInput(t.ctx(now), s.callId, "6");
  if (r.action === "gather_sticky") r = await E.handleStickyChoice(t.ctx(now), s.callId, "2");
  await E.handleDialResult(t.ctx(now), s.callId, "answered");
  await E.transferCall(t.ctx(now), { callId: s.callId, fromMemberId: null, toMemberId: t.member(agent).id, result: "answered" });
  await E.hangup(t.ctx(at(now, 0.1)), s.callId);
}

describe("who is sticky agent for which client (2026-12-02)", () => {
  it("matches what the IVR would offer, per client and department", async () => {
    const t = await setup();
    await seed(t, "Hiren");
    const now = at(MON_11AM, 1);
    const rows = await stickyMap(t.store, { now, simulated: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_id: t.client.id, client_name: "Rahul Client", agent: "Hiren", department: "GST", ivr_key: 6 });
    const gst = (await t.store.list<Department>("departments", { eq: { ivr_key: 6 } }))[0];
    const ivr = await findStickyAgent(t.store, { clientId: t.client.id, phone: t.phone, departmentId: gst.id, now, stickyDays: DEFAULT_ROUTING_CONFIG.sticky_days, simulated: true });
    expect(ivr?.agent.full_name).toBe("Hiren");
    expect(rows[0].expires_at).toBe(ivr?.expiresAt);
  });

  it("the newest conversation wins; filters by member and by client", async () => {
    const t = await setup();
    await seed(t, "Hiren");
    await seed(t, "Komal", at(MON_11AM, 1));
    await seed(t, "Hiren", MON_11AM, "+919800000077"); // an unknown caller, by number
    const now = at(MON_11AM, 2);
    const rows = await stickyMap(t.store, { now, simulated: true });
    expect(rows.map((r) => [r.client_name ?? r.phone, r.agent])).toEqual([["+919800000077", "Hiren"], ["Rahul Client", "Komal"]]);
    expect((await stickyMap(t.store, { now, simulated: true, memberId: t.member("Hiren").id })).map((r) => r.phone)).toEqual(["+919800000077"]);
    expect((await stickyMap(t.store, { now, simulated: true, clientId: t.client.id })).map((r) => r.agent)).toEqual(["Komal"]);
  });

  it("ends after the sticky days and when the agent is inactive; real and test calls never mix", async () => {
    const t = await setup();
    await seed(t, "Hiren");
    expect(await stickyMap(t.store, { now: at(MON_11AM, 24 * 8), simulated: true })).toEqual([]);
    expect(await stickyMap(t.store, { now: at(MON_11AM, 1), simulated: false })).toEqual([]);
    await t.store.update("team_members", t.member("Hiren").id, { is_active: false });
    expect(await stickyMap(t.store, { now: at(MON_11AM, 1), simulated: true })).toEqual([]);
  });

  it("who may see what", () => {
    const agent = { role: "agent", memberId: "a1" }, admin = { role: "admin", memberId: null };
    expect(stickyFilter(agent, { mine: "1" })).toEqual({ memberId: "a1" });
    expect(stickyFilter(agent, { member: "a1" })).toEqual({ memberId: "a1" });
    expect(stickyFilter(agent, { client: "c1" })).toEqual({ clientId: "c1" });
    expect(() => stickyFilter(agent, { member: "b2" })).toThrow(/only see your own/);
    expect(() => stickyFilter(agent, { all: "1" })).toThrow(/Only admins/);
    expect(stickyFilter(admin, { all: "1" })).toEqual({});
    expect(stickyFilter(admin, { member: "b2" })).toEqual({ memberId: "b2" });
    expect(() => stickyFilter(admin, { mine: "1" })).toThrow(/not linked/);
  });

  it("the query needs exactly one valid filter", () => {
    const id = "6f1c2b8e-1d2a-4c3b-9a8e-123456789abc";
    expect(stickyQuerySchema.safeParse({ client: id }).success).toBe(true);
    expect(stickyQuerySchema.safeParse({ mine: "1" }).success).toBe(true);
    expect(stickyQuerySchema.safeParse({}).success).toBe(false);
    expect(stickyQuerySchema.safeParse({ client: id, mine: "1" }).success).toBe(false);
    expect(stickyQuerySchema.safeParse({ member: "x" }).success).toBe(false);
    expect(stickyQuerySchema.safeParse({ all: "yes" }).success).toBe(false);
  });
});
