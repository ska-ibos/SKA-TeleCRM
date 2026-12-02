import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { findLastContact } from "@/lib/routing/last-contact.service";
import { routingConfigSchema } from "@/lib/validations";
import { DEFAULT_ROUTING_CONFIG } from "@/lib/constants";
import { at, MON_11AM, setPrompts, setup } from "../helpers";
import type { CallSession } from "@/types";

/** Komal (extension 205) answers a call from the test client, which makes her the last contact. */
async function talkToKomal(t: Awaited<ReturnType<typeof setup>>, now = MON_11AM) {
  await t.store.update("team_members", t.member("Komal").id, { extension: "205" });
  const s = await E.startInbound(t.ctx(now), { from: t.phone });
  expect((await E.handleInput(t.ctx(now), s.callId, "205")).agent?.name).toBe("Komal");
  await E.handleDialResult(t.ctx(now), s.callId, "answered");
  await E.hangup(t.ctx(at(now, 0.05)), s.callId);
  return s.callId;
}
const sessionOf = async (t: Awaited<ReturnType<typeof setup>>, callId: string) =>
  (await t.store.list<CallSession>("call_sessions", { eq: { call_id: callId } }))[0];

describe("'You last spoke with X, press 1' before the menu (2026-12-02)", () => {
  it("a first-time caller hears the menu straight away", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect(s.prompt).toMatch(/swagat/);
    expect(s.prompt).not.toMatch(/Pichhli baar/);
  });

  it("a returning caller is offered the person they last spoke with; 1 rings them", async () => {
    const t = await setup();
    await talkToKomal(t);
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    expect(s.action).toBe("gather");
    expect(s.prompt).toBe("For English, press 0. Pichhli baar aapki baat Komal se hui thi. Komal se baat karne ke liye 1 dabaiye. Baaki options ke liye 2 dabaiye.");
    expect(s.trail.join(" | ")).toContain("Offered last contact Komal");
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "1");
    expect(r).toMatchObject({ action: "dial", agent: { name: "Komal" } });
    expect(r.reason).toContain("last spoke with: Komal");
  });

  it("2 plays the menu, after which 1 is the CRM desk again", async () => {
    const t = await setup();
    await talkToKomal(t);
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const menu = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "2");
    expect(menu.action).toBe("gather");
    expect(menu.prompt).toMatch(/swagat/);
    expect((await sessionOf(t, s.callId)).context.lastOffer?.done).toBe(true);
    expect((await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "1")).agent?.name).toBe("Jinofer");
  });

  it("a department key during the offer goes to that department at once", async () => {
    const t = await setup();
    await talkToKomal(t);
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "6");
    expect(r.action).toBe("dial");
    expect(r.reason).toContain("Key 6");
  });

  it("0 switches language and repeats the offer in English", async () => {
    const t = await setup();
    await talkToKomal(t);
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleInput(t.ctx(at(MON_11AM, 2)), s.callId, "0");
    expect(r.prompt).toBe("You last spoke with Komal. To talk to Komal again, press 1. For all other options, press 2.");
  });

  it("no key during the offer goes to the CRM desk", async () => {
    const t = await setup();
    await talkToKomal(t);
    const s = await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone });
    const r = await E.handleNoInput(t.ctx(at(MON_11AM, 2)), s.callId);
    expect(r.agent?.name).toBe("Jinofer");
    expect(r.reason).toContain("last-contact offer");
  });

  it("is not offered after the sticky days, for an inactive person, or when the message is empty", async () => {
    const t = await setup();
    await talkToKomal(t);
    const old = await E.startInbound(t.ctx(at(MON_11AM, 24 * 30)), { from: t.phone });
    expect(old.prompt).not.toMatch(/Pichhli baar/);

    await t.store.update("team_members", t.member("Komal").id, { is_active: false });
    expect((await E.startInbound(t.ctx(at(MON_11AM, 2)), { from: t.phone })).prompt).not.toMatch(/Pichhli baar/);
    await t.store.update("team_members", t.member("Komal").id, { is_active: true });

    await setPrompts(t.store, { last_contact: "" });
    expect((await E.startInbound(t.ctx(at(MON_11AM, 3)), { from: t.phone })).prompt).not.toMatch(/Pichhli baar/);
  });

  it("counts answered outbound calls too, newest conversation wins", async () => {
    const t = await setup();
    await talkToKomal(t);
    await E.placeOutbound(t.ctx(at(MON_11AM, 1)), { agentId: t.member("Hiren").id, to: t.phone, result: "answered" });
    const hit = await findLastContact(t.store, { clientId: t.client.id, phone: t.phone, now: at(MON_11AM, 2), days: 7, simulated: true });
    expect(hit?.agent.full_name).toBe("Hiren");
    // a missed outbound call is not a conversation
    await E.placeOutbound(t.ctx(at(MON_11AM, 1.5)), { agentId: t.member("Shruti").id, to: t.phone, result: "no_answer" });
    expect((await findLastContact(t.store, { clientId: t.client.id, phone: t.phone, now: at(MON_11AM, 2), days: 7, simulated: true }))?.agent.full_name).toBe("Hiren");
  });

  it("Settings: the message needs {name}, may be empty to turn it off, and allows nothing else", () => {
    const ok = (last_contact: string) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...DEFAULT_ROUTING_CONFIG.prompts, last_contact } }).success;
    expect(ok("You spoke with {name}. Press 1.")).toBe(true);
    expect(ok("")).toBe(true);
    expect(ok("Press 1 for your agent")).toBe(false);
    expect(ok("{name} from {department}")).toBe(false);
    expect(ok(`{name} ${"x".repeat(300)}`)).toBe(false);
  });
});
