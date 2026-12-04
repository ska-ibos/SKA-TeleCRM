import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { routingConfigSchema } from "@/lib/validations";
import { DEFAULT_ROUTING_CONFIG } from "@/lib/constants";
import { at, MON_11AM, setPrompts, setup } from "../helpers";
import type { Call, CallSession, Department } from "@/types";

type T = Awaited<ReturnType<typeof setup>>;
/** A call for department `key`, answered by the CRM desk and transferred to `agent`: `agent` becomes sticky for it. */
async function makeSticky(t: T, agent: string, key = "6", now = MON_11AM) {
  const s = await E.startInbound(t.ctx(now), { from: t.phone });
  let r = await E.handleInput(t.ctx(now), s.callId, key);
  if (r.action === "gather" && r.prompt?.includes("Pichhli baar")) r = await E.handleInput(t.ctx(now), s.callId, key); // offer -> key
  if (r.action === "gather_sticky") r = await E.handleStickyChoice(t.ctx(now), s.callId, "2");
  await E.handleDialResult(t.ctx(now), s.callId, "answered");
  await E.transferCall(t.ctx(now), { callId: s.callId, fromMemberId: null, toMemberId: t.member(agent).id, result: "answered" });
  await E.hangup(t.ctx(at(now, 0.1)), s.callId);
}
const sessionOf = async (t: T, callId: string) => (await t.store.list<CallSession>("call_sessions", { eq: { call_id: callId } }))[0];
const OFFER = /Pichhli baar/;

describe("sticky agent offered before the menu (2026-12-02)", () => {
  it("a caller without a sticky agent hears the menu straight away", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect(s.prompt).toMatch(/swagat/);
    expect(s.prompt).not.toMatch(OFFER);
  });

  it("offers the sticky agent; 1 rings them and the call counts for their department", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    expect(s.prompt).toBe("For English, press 0. Pichhli baar aapki baat Hiren se hui thi. Hiren se baat karne ke liye 1 dabaiye. Baaki options ke liye 2 dabaiye.");
    expect(s.trail.join(" | ")).toContain("Offered sticky agent Hiren (GST");
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "1");
    expect(r).toMatchObject({ action: "dial", agent: { name: "Hiren" } });
    expect(r.reason).toContain("sticky agent: Hiren");
    const gst = (await t.store.list<Department>("departments", { eq: { ivr_key: 6 } }))[0];
    expect((await t.store.get<Call>("calls", s.callId))?.department_id).toBe(gst.id);
  });

  it("without a sticky agent, offers the last person they spoke with (either direction, 2026-12-04)", async () => {
    const t = await setup();
    await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: t.phone, result: "answered" });
    const s1 = await E.startInbound(t.ctx(at(MON_11AM, 1)), { from: t.phone });
    expect(s1.prompt).toContain("baat Shruti se");
    expect(s1.trail.join(" | ")).toContain("Offered last contact Shruti");
    // a newer conversation (extension call answered by Komal) wins
    await t.store.update("team_members", t.member("Komal").id, { extension: "205" });
    const x = await E.startInbound(t.ctx(at(MON_11AM, 1.5)), { from: t.phone });
    await E.handleInput(t.ctx(at(MON_11AM, 1.5)), x.callId, "2"); // menu
    await E.handleInput(t.ctx(at(MON_11AM, 1.5)), x.callId, "205");
    await E.handleDialResult(t.ctx(at(MON_11AM, 1.5)), x.callId, "answered");
    await E.hangup(t.ctx(at(MON_11AM, 1.6)), x.callId);
    expect((await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone })).prompt).toContain("baat Komal se");
  });

  it("a sticky agent beats a newer conversation with someone else", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    await E.placeOutbound(t.ctx(at(MON_11AM, 1)), { agentId: t.member("Shruti").id, to: t.phone, result: "answered" });
    expect((await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone })).prompt).toContain("baat Hiren se");
  });

  it("with sticky agents in two departments, the most recent one is offered", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren", "6");
    await makeSticky(t, "Shruti", "9", at(MON_11AM, 1));
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    expect(s.prompt).toContain("baat Shruti se");
  });

  it("2 plays the menu, after which 1 is the CRM desk again", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const menu = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "2");
    expect(menu.prompt).toMatch(/swagat/);
    expect((await sessionOf(t, s.callId)).context.lastOffer?.done).toBe(true);
    expect((await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "1")).agent?.name).toBe("Jinofer");
  });

  it("a department key during the offer goes to that department at once", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "6");
    expect(r.action).toBe("gather_sticky"); // GST's own sticky offer
    expect(r.agent?.name).toBe("Hiren");
  });

  it("0 switches language and repeats the offer in English", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "0");
    expect(r.prompt).toBe("You last spoke with Hiren. To talk to Hiren again, press 1. For all other options, press 2.");
  });

  it("no key during the offer goes to the CRM desk", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleNoInput(t.ctx(at(MON_11AM, 2)), s.callId);
    expect(r.agent?.name).toBe("Jinofer");
    expect(r.reason).toContain("last-contact offer");
  });

  it("not offered after 30 days, for an inactive person, or when the message is empty", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    expect((await E.startInbound(t.ctx(at(MON_11AM, 24 * 31)), { from: t.phone })).prompt).not.toMatch(OFFER); // past 30 days
    await t.store.update("team_members", t.member("Hiren").id, { is_active: false });
    expect((await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone })).prompt).not.toMatch(OFFER);
    await t.store.update("team_members", t.member("Hiren").id, { is_active: true });
    await setPrompts(t.store, { last_contact: "" });
    expect((await E.startInbound(t.ctx(at(MON_11AM, 3)), { from: t.phone })).prompt).not.toMatch(OFFER);
  });

  it("a slow database never delays the start of a call: no offer on that call instead (2026-12-04)", async () => {
    const t = await setup();
    await makeSticky(t, "Hiren");
    const list = t.store.list.bind(t.store);
    // every calls lookup takes 3 s, like the slow database that dropped calls
    t.store.list = (async (table: string, q?: unknown) => {
      if (table === "calls") await new Promise((r) => setTimeout(r, 3000));
      return list(table as never, q as never);
    }) as typeof t.store.list;
    const started = Date.now();
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    expect(Date.now() - started).toBeLessThan(E.OFFER_BUDGET_MS + 800);
    expect(s.prompt).not.toMatch(OFFER);
    await new Promise((r) => setTimeout(r, 3500)); // the late lookup finishes...
    t.store.list = list;
    const session = (await t.store.list<CallSession>("call_sessions", { eq: { call_id: s.callId } }))[0];
    expect(session.context.lastOffer).toBeFalsy(); // ...and changes nothing
  }, 10_000);

  it("Settings: the message needs {name}, may be empty to turn it off, and allows nothing else", () => {
    const ok = (last_contact: string) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...DEFAULT_ROUTING_CONFIG.prompts, last_contact } }).success;
    expect(ok("You spoke with {name}. Press 1.")).toBe(true);
    expect(ok("")).toBe(true);
    expect(ok("Press 1 for your agent")).toBe(false);
    expect(ok("{name} from {department}")).toBe(false);
    expect(ok(`{name} ${"x".repeat(300)}`)).toBe(false);
  });
});
