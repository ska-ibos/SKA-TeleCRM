import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory.store";
import * as Flow from "@/lib/telephony/exotel.flow";
import * as E from "@/lib/routing/routing.engine";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, CallSession, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/**
 * The live call of 2026-12-04 13:16, end to end through the Exotel steps: offered the last
 * contact, 0 (Hindi), 2 (menu), 5 (MIS). With "No sticky for a department = Ring the department
 * team" key 5 must ring the MIS team, one after another, and only then the CRM desk.
 */
const PHONES: Record<string, string> = { Jinofer: "+919811100001", Urja: "+919811100011", Prachi: "+919811100012", Vilas: "+919811100013", Shruti: "+919811100003" };
const live: TelephonyProvider = {
  name: "exotel", isSimulation: false, isConfigured: () => true,
  dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
  placeOutbound: async () => ({ providerCallId: "x" }),
};

async function setupLive(deptMiss: "crm" | "ring_department_group") {
  const store = new MemoryStore();
  await setPrompts(store);
  await store.insert("routing_config", { key: "dept_miss_behavior", value: deptMiss });
  const team = await store.list<TeamMember>("team_members");
  const member = (n: string) => team.find((m) => m.full_name === n)!;
  for (const [n, phone] of Object.entries(PHONES)) await store.update("team_members", member(n).id, { phone });
  const client = await store.insert<{ id: string }>("clients", { name: "Ganesh Textiles", status: "active" });
  await store.insert("client_phone_numbers", { client_id: client.id, phone: "+919909022001", label: "mobile", is_primary: true });
  const ctx = (now: Date): EngineCtx => ({ store, provider: live, now });
  const q = (CallSid: string, extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams => ({ CallSid, CallFrom: "09909022001", CallTo: "09513886363", ...extra });
  const nameOf = (phone: string) => Object.entries(PHONES).find(([, p]) => p === phone)?.[0];
  return { store, member, ctx, q, nameOf };
}

describe("IVR department keys, end to end through the Exotel steps", () => {
  it("offer -> 0 -> 2 -> 5 rings the MIS team (not the CRM desk), one by one, then the desk", async () => {
    const t = await setupLive("ring_department_group");
    // Shruti spoke with this caller earlier today: the offer comes first
    await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: "99090 22001", result: "answered" });
    const s = "CA-mis";
    const now = at(MON_11AM, 1);
    await Flow.start(t.ctx(now), t.q(s));
    expect((await Flow.gather(t.ctx(now), t.q(s))).gather_prompt.text).toContain("Pichhli baar");
    expect((await Flow.input(t.ctx(now), t.q(s, { digits: '"0"' }))).select).toBe("menu"); // Hindi
    expect((await Flow.input(t.ctx(now), t.q(s, { digits: '"2"' }))).select).toBe("menu"); // the menu
    const r = await Flow.input(t.ctx(now), t.q(s, { digits: '"5"' }));
    expect(r.select).toBe("dial");
    expect(r.step.reason).toContain("ringing MIS team");
    const rung: string[] = [];
    let c = await Flow.connect(t.ctx(now), t.q(s));
    for (let i = 0; i < 6 && c.destination.numbers.length; i++) {
      const who = t.nameOf(c.destination.numbers[0])!;
      if (rung.at(-1) === who) break; // the same number again = Exotel stops
      rung.push(who);
      c = await Flow.connect(t.ctx(now), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: c.destination.numbers[0].replace("+91", "0") }));
    }
    expect(rung.slice(0, 3).sort()).toEqual(["Prachi", "Urja", "Vilas"]);
    expect(rung[3]).toBe("Jinofer"); // only after the whole MIS team: the CRM desk
  });

  it("an answered MIS call makes that person the MIS sticky agent for the next call", async () => {
    const t = await setupLive("ring_department_group");
    const s = "CA-mis-1", now = MON_11AM;
    await Flow.start(t.ctx(now), t.q(s));
    await Flow.input(t.ctx(now), t.q(s, { digits: '"5"' }));
    const first = t.nameOf((await Flow.connect(t.ctx(now), t.q(s))).destination.numbers[0])!;
    await Flow.end(t.ctx(at(now, 0.1)), t.q(s, { DialCallStatus: "completed", DialCallDuration: "60" }));
    const call = (await t.store.list<Call>("calls", { eq: { provider_call_id: s } }))[0];
    expect(call.status).toBe("completed");
    const s2 = "CA-mis-2", later = at(now, 2);
    await Flow.start(t.ctx(later), t.q(s2));
    expect((await Flow.gather(t.ctx(later), t.q(s2))).gather_prompt.text).toContain(`Pichhli baar aapki baat ${first} se`);
    const session = async () => (await t.store.list<CallSession>("call_sessions", { eq: { call_id: (await t.store.list<Call>("calls", { eq: { provider_call_id: s2 } }))[0].id } }))[0];
    expect((await session()).context.lastOffer?.departmentId).toBeTruthy(); // offered as the MIS sticky agent
  });

  it("the old setting (Send to CRM desk) is what rang Rupal on the live call", async () => {
    const t = await setupLive("crm");
    const s = "CA-crm";
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const r = await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"5"' }));
    expect(r.step.reason).toContain("no valid sticky agent, CRM desk");
    expect(t.nameOf((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers[0])).toBe("Jinofer");
  });
});

describe("2026-12-04 fixes, through the Exotel steps", () => {
  it("an extension typed during the 'you last spoke with' offer rings that extension, not the offered person", async () => {
    const t = await setupLive("ring_department_group");
    await t.store.update("team_members", t.member("Prachi").id, { extension: "12" });
    await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: "99090 22001", result: "answered" });
    const s = "CA-ext", now = at(MON_11AM, 1);
    await Flow.start(t.ctx(now), t.q(s));
    const offer = await Flow.gather(t.ctx(now), t.q(s));
    expect(offer.gather_prompt.text).toContain("Pichhli baar aapki baat Shruti");
    expect(offer).toMatchObject({ max_input_digits: 7, finish_on_key: "#" }); // the whole extension arrives
    const r = await Flow.input(t.ctx(now), t.q(s, { digits: '"12"' }));
    expect(r.select).toBe("dial");
    expect(t.nameOf((await Flow.connect(t.ctx(now), t.q(s))).destination.numbers[0])).toBe("Prachi");
  });

  it("1 alone during the offer still rings the offered person", async () => {
    const t = await setupLive("ring_department_group");
    await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: "99090 22001", result: "answered" });
    const s = "CA-one", now = at(MON_11AM, 1);
    await Flow.start(t.ctx(now), t.q(s));
    await Flow.input(t.ctx(now), t.q(s, { digits: '"1"' }));
    expect(t.nameOf((await Flow.connect(t.ctx(now), t.q(s))).destination.numbers[0])).toBe("Shruti");
  });

  it.each([
    ["busy", "Prachi is busy on another call."],
    ["no-answer", "Prachi is not answering right now."],
    ["failed", "Prachi's phone could not be reached."],
  ])("when the extension's phone gives '%s', the caller is told so, then who the call goes to", async (status, said) => {
    const t = await setupLive("ring_department_group");
    process.env.EXOTEL_ANNOUNCE_REDIRECT = "on";
    try {
      await t.store.update("team_members", t.member("Prachi").id, { extension: "12" });
      await setPrompts(t.store, { main_language: "en" });
      const s = `CA-${status}`;
      await Flow.start(t.ctx(MON_11AM), t.q(s));
      await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"12"' }));
      await Flow.connect(t.ctx(MON_11AM), t.q(s));
      await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: status, DialWhomNumber: "09811100012" }));
      const words = await Flow.prompt(t.ctx(MON_11AM), t.q(s));
      expect(words).toBe(`${said} Your call is being transferred. Please stay on the line. We are connecting you to Jinofer.`);
    } finally { delete process.env.EXOTEL_ANNOUNCE_REDIRECT; }
  });

  it("short forms are spelled out for the phone voice: F A, C R M, G S T, M I S, R O C", async () => {
    const { speakable } = await import("@/lib/utils/speech");
    expect(speakable("For FA 360, press 3. For our CRM team, press 1. GST, MIS, ROC, KYC.")).toBe("For F A 360, press 3. For our C R M team, press 1. G S T, M I S, R O C, K Y C.");
    expect(speakable("FAQ, CRMs and fast")).toBe("FAQ, CRMs and fast"); // whole words only
  });
});
