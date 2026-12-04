import { afterEach, describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import { MemoryStore } from "@/lib/data/memory.store";
import { SimulationProvider } from "@/lib/telephony/simulation.provider";
import { assertWebhook, webhookUrl } from "@/lib/telephony/webhook";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, CallSession, Reminder, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/** Stand-in for Exotel: real-call semantics (isSimulation=false), no network. */
function liveProvider() {
  const placed: { to: string; agent: string }[] = [];
  const p: TelephonyProvider & { placed: typeof placed } = {
    name: "exotel", isSimulation: false, placed,
    isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }),
    transfer: async () => ({ providerRef: null }),
    placeOutbound: async ({ agent, to }) => { placed.push({ agent: agent.full_name, to }); return { providerCallId: `CA-out-${placed.length}` }; },
  };
  return p;
}

const PHONES: Record<string, string> = { Jinofer: "+919811100001", Hiren: "+919811100002", Shruti: "+919811100003" };

async function setupLive(opts: { defaultLanguage?: boolean } = {}) {
  const store = new MemoryStore();
  if (!opts.defaultLanguage) await setPrompts(store); // Hindi main, as the routing assertions below expect
  const live = liveProvider();
  const team = await store.list<TeamMember>("team_members");
  const member = (n: string) => team.find((m) => m.full_name === n)!;
  for (const [n, phone] of Object.entries(PHONES)) await store.update("team_members", member(n).id, { phone });
  const client = await store.insert<{ id: string }>("clients", { name: "Tapovan Impex", status: "active" });
  await store.insert("client_phone_numbers", { client_id: client.id, phone: "+919909022001", label: "mobile", is_primary: true });
  const ctx = (now: Date): EngineCtx => ({ store, provider: live, now });
  let n = 0;
  const sid = () => `CA-${++n}`;
  /** Exotel's query params for one applet hit */
  const q = (CallSid: string, extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams =>
    ({ CallSid, CallFrom: "09909022001", CallTo: "09513886363", ...extra });
  const callOf = async (s: string) => (await store.list<Call>("calls", { eq: { provider_call_id: s } }))[0];
  return { store, live, member, client, ctx, sid, q, callOf };
}

describe("Exotel call flow", () => {
  it("greets a known caller by name, routes key 1 to the CRM desk's mobile and logs who answered", async () => {
    const t = await setupLive();
    const s = t.sid();
    expect((await Flow.start(t.ctx(MON_11AM), t.q(s))).select).toBe("menu");
    const g = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(g.gather_prompt.text).toMatch(/^Namaste Tapovan Impex ji! Yeh call record ki ja rahi hai\. For English, press 0\. Single Key Advisory mein aapka swagat hai/);
    expect(g).toMatchObject({ finish_on_key: "#", max_input_digits: 7 });

    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"1"' }))).select).toBe("dial");
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers).toEqual([PHONES.Jinofer]);

    const r = await Flow.end(t.ctx(at(MON_11AM, 0.1)), t.q(s, { DialCallStatus: "completed", DialCallDuration: "120", DialWhomNumber: "09811100001" }));
    expect(r.select).toBe("ended");
    const call = await t.callOf(s);
    expect(call).toMatchObject({ status: "completed", answered_agent_id: t.member("Jinofer").id, is_simulated: false, provider: "exotel" });
    expect(call.duration_sec).toBe(120);
  });

  it("learns a sticky agent from a recorded transfer and offers it by name on the next call", async () => {
    const t = await setupLive();
    const first = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(first));
    await Flow.input(t.ctx(MON_11AM), t.q(first, { digits: '"6"' })); // GST, no sticky yet -> CRM desk
    const call = await t.callOf(first);
    await E.handleDialResult(t.ctx(MON_11AM), call.id, "answered");
    await E.transferCall(t.ctx(MON_11AM), { callId: call.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id, result: "answered" });
    await Flow.end(t.ctx(at(MON_11AM, 0.2)), t.q(first));

    const next = t.sid();
    await Flow.start(t.ctx(at(MON_11AM, 24)), t.q(next));
    expect((await Flow.input(t.ctx(at(MON_11AM, 24)), t.q(next, { digits: '"6"' }))).select).toBe("sticky");
    const g = await Flow.gather(t.ctx(at(MON_11AM, 24)), t.q(next));
    expect(g.gather_prompt.text).toBe("G S T ke liye aapki pichhli baat Hiren se hui thi. Hiren se baat karne ke liye 1 dabaiye, nahi toh 2 dabaiye.");
    expect(g.max_input_digits).toBe(1);
    expect((await Flow.input(t.ctx(at(MON_11AM, 24)), t.q(next, { digits: '"1"' }))).select).toBe("dial");
    expect((await Flow.connect(t.ctx(at(MON_11AM, 24)), t.q(next))).destination.numbers).toEqual([PHONES.Hiren]);
  });

  it("falls back from a missed agent to the CRM desk, then to voicemail with a callback reminder and the recording", async () => {
    const t = await setupLive();
    await t.store.update("team_members", t.member("Hiren").id, { extension: "205" });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"205#"' }))).select).toBe("dial");
    expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).toContain("extension 2 0 5");
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers).toEqual([PHONES.Hiren]);

    // Hiren does not pick up -> Exotel re-fetches -> CRM desk
    const c2 = await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100002" }));
    expect(c2.destination.numbers).toEqual([PHONES.Jinofer]);
    // 2026-12-01: the caller is told who missed it and who the call goes to now
    expect(c2.start_call_playback).toEqual({ playback_to: "both", type: "text", value: "Hiren अभी कॉल नहीं ले पाए। आपकी कॉल Jinofer को ट्रांसफ़र की जा रही है।" });
    // the first Connect of a call has no announcement
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(t.sid()))).start_call_playback).toBeUndefined();
    // CRM desk busy too -> same number again, so Exotel stops and takes "nobody answered" -> Voicemail
    const c3 = await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "busy", DialWhomNumber: "09811100001" }));
    expect(c3.destination.numbers).toEqual([PHONES.Jinofer]);
    expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).toMatch(/team vyast hai/);

    await Flow.voicemail(t.ctx(MON_11AM), t.q(s, { RecordingUrl: "https://recordings.exotel.com/vm1.mp3" }));
    const call = await t.callOf(s);
    expect(call.status).toBe("voicemail");
    expect(await t.store.list<Reminder>("reminders", { eq: { call_id: call.id } })).toHaveLength(1);
    expect(await t.store.list("recordings", { eq: { call_id: call.id } })).toMatchObject([{ kind: "voicemail", provider_url: "https://recordings.exotel.com/vm1.mp3" }]);
  });

  it("skips agents without a mobile number on live calls", async () => {
    const t = await setupLive();
    await t.store.update("team_members", t.member("Komal").id, { extension: "301" }); // Komal has no phone
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const r = await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "301" }));
    expect(r.step.agent?.name).toBe("Jinofer");
    expect(r.step.reason).toContain("Komal has no phone number");
  });

  it("after hours goes straight to the voicemail branch", async () => {
    const t = await setupLive();
    const s = t.sid();
    const sunday = new Date("2026-11-08T05:30:00Z");
    expect((await Flow.start(t.ctx(sunday), t.q(s))).select).toBe("voicemail");
    expect(await Flow.prompt(t.ctx(sunday), t.q(s))).toMatch(/सोमवार से शनिवार/);
  });

  it("duplicate or late callbacks replay instead of failing the call", async () => {
    const t = await setupLive();
    const s = t.sid();
    // Gather reached before the start passthru: the call is registered there
    await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(await t.store.list("calls")).toHaveLength(1);
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" }))).select).toBe("dial");
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" }))).select).toBe("dial");
    await Flow.end(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "completed", DialCallDuration: "5" }));
    await Flow.end(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "completed", DialCallDuration: "5" }));
    expect((await t.callOf(s)).status).toBe("completed");
  });

  it("no key pressed (Gather 'no input' exit) rings the CRM desk; a late duplicate replays", async () => {
    const t = await setupLive();
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const r = await Flow.noinput(t.ctx(MON_11AM), t.q(s));
    expect(r.select).toBe("dial");
    expect(r.step.reason).toContain("No input after the menu");
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers).toEqual([PHONES.Jinofer]);
    // duplicate callback while already ringing: no second transition
    expect((await Flow.noinput(t.ctx(MON_11AM), t.q(s))).select).toBe("dial");
    expect((await t.callOf(s)).routed_agent_id).toBe(t.member("Jinofer").id);
  });

  it("no choice after the sticky offer goes to the CRM desk, not the offered agent", async () => {
    const t = await setupLive();
    const first = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(first));
    await Flow.input(t.ctx(MON_11AM), t.q(first, { digits: "6" }));
    const call = await t.callOf(first);
    await E.handleDialResult(t.ctx(MON_11AM), call.id, "answered");
    await E.transferCall(t.ctx(MON_11AM), { callId: call.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id, result: "answered" });
    await Flow.end(t.ctx(at(MON_11AM, 0.2)), t.q(first));

    const next = t.sid();
    await Flow.start(t.ctx(at(MON_11AM, 24)), t.q(next));
    expect((await Flow.input(t.ctx(at(MON_11AM, 24)), t.q(next, { digits: "6" }))).select).toBe("sticky");
    const r = await Flow.noinput(t.ctx(at(MON_11AM, 24)), t.q(next));
    expect(r.select).toBe("dial");
    expect((await Flow.connect(t.ctx(at(MON_11AM, 24)), t.q(next))).destination.numbers).toEqual([PHONES.Jinofer]);
  });

  it("no input with no reachable CRM desk member goes to voicemail", async () => {
    const t = await setupLive();
    for (const m of await t.store.list<TeamMember>("team_members")) await t.store.update("team_members", m.id, { phone: null });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    expect((await Flow.noinput(t.ctx(MON_11AM), t.q(s))).select).toBe("voicemail");
  });

  it("noinput without a CallSid is rejected", async () => {
    const t = await setupLive();
    await expect(Flow.noinput(t.ctx(MON_11AM), { CallFrom: "09909022001" })).rejects.toMatchObject({ status: 400 });
  });

  it("re-prompts after an invalid key without repeating the welcome", async () => {
    const t = await setupLive();
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"99"' }))).select).toBe("menu"); // unknown extension
    const g = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(g.gather_prompt.text).toMatch(/^Maaf kijiye, humein sahi input nahi mila/);
    expect(g.gather_prompt.text).not.toContain("Namaste");
  });
});

describe("language choice: English first (default settings)", () => {
  it("greets in English, offers Hindi on 0, and otherwise continues in English", async () => {
    const t = await setupLive({ defaultLanguage: true });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const g = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(g.gather_prompt.text).toBe(
      "Hello Tapovan Impex! This call is being recorded. Hindi mein baat karne ke liye 0 dabaiye. Welcome to Single Key Advisory. If you know the extension of the team member you want, dial the extension followed by hash. For our C R M team, press 1. For a missed call, press 2. For F A 360, press 3. For Internal Audit, press 4. For M I S, press 5. For G S T, press 6. For Income Tax, press 7. For Accounting, press 8. For R O C, press 9."); // short forms spelled out for the phone voice (2026-12-01)
    // the repeat leaves the language option out: it is said once per call (2026-12-04)
    expect(g.repeat_gather_prompt.text).toMatch(/^Sorry, we did not get a valid input. Please try again. Welcome to Single Key Advisory/);
    expect(g.repeat_gather_prompt.text).not.toContain("Hindi mein");
    // no 0: the call stays in English
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "99" }));
    expect((await Flow.gather(t.ctx(MON_11AM), t.q(s))).gather_prompt.text).toMatch(/^Sorry, we did not get a valid input/);
  });

  it("key 0 switches the menu and the rest of the call to Hindi", async () => {
    const t = await setupLive({ defaultLanguage: true });
    await t.store.update("team_members", t.member("Jinofer").id, { extension: "14" });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const r = await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "\"0\"" }));
    expect(r.select).toBe("menu");
    expect(r.step.trail).toContain("Key 0 -> Hindi");
    const hi = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(hi.gather_prompt.text).toMatch(/^Single Key Advisory mein aapka swagat hai/);
    expect(hi.gather_prompt.text).not.toMatch(/Hello|recorded|0 dabaiye|press/);
    expect(hi.repeat_gather_prompt.text).toMatch(/^Maaf kijiye/);
    // pressing 0 again only replays the Hindi menu
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "0" }));
    expect((await Flow.gather(t.ctx(MON_11AM), t.q(s))).gather_prompt.text).toMatch(/^Single Key Advisory mein/);
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" }));
    expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).toMatch(/^Aapko Jinofer se connect kiya ja raha hai/);
  });

  it("after hours plays the English after-hours message", async () => {
    const t = await setupLive({ defaultLanguage: true });
    const s = t.sid();
    const sunday = new Date("2026-11-08T05:30:00Z");
    await Flow.start(t.ctx(sunday), t.q(s));
    expect(await Flow.prompt(t.ctx(sunday), t.q(s))).toMatch(/^Thank you for calling Single Key Advisory. Our office is open Monday to Saturday/);
  });

  it("the simulator follows the same rules", async () => {
    const t = await setupLive({ defaultLanguage: true });
    const step = await E.startInbound(t.ctx(MON_11AM), { from: "+919909022001" });
    expect(step.prompt).toMatch(/^Hindi mein baat karne ke liye 0 dabaiye. Welcome to Single Key Advisory/);
    expect((await E.handleInput(t.ctx(MON_11AM), step.callId, "0")).prompt).toMatch(/^Single Key Advisory mein aapka swagat hai/);
  });
});

describe("language choice: Hindi as the main language (Settings -> Main language = Hindi)", () => {
  /** A previous call where Hiren took the GST call, so the next GST call offers Hiren (sticky). */
  async function withGstSticky(t: Awaited<ReturnType<typeof setupLive>>) {
    const first = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(first));
    await Flow.input(t.ctx(MON_11AM), t.q(first, { digits: "6" }));
    const call = await t.callOf(first);
    await E.handleDialResult(t.ctx(MON_11AM), call.id, "answered");
    await E.transferCall(t.ctx(MON_11AM), { callId: call.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id, result: "answered" });
    await Flow.end(t.ctx(at(MON_11AM, 0.2)), t.q(first));
  }

  it("offers English before the Hindi menu, then plays the English menu once 0 is pressed", async () => {
    const t = await setupLive();
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const hi = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(hi.gather_prompt.text).toContain("For English, press 0. Single Key Advisory mein aapka swagat hai");
    expect(hi.repeat_gather_prompt.text).not.toContain("For English, press 0."); // said once per call (2026-12-04)

    const r = await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"0"' }));
    expect(r.select).toBe("menu");
    expect(r.step.trail).toContain("Key 0 -> English");
    const en = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(en.gather_prompt.text).toMatch(/^Welcome to Single Key Advisory\. .*For our C R M team, press 1\./);
    expect(en.gather_prompt.text).not.toMatch(/Namaste|record ki|press 0|dabaiye/);
    expect(en.repeat_gather_prompt.text).toMatch(/^Sorry, we did not get a valid input/);

    // choosing English does not use up the re-prompt: a wrong key now re-prompts in English
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "99" }))).select).toBe("menu");
    expect((await Flow.gather(t.ctx(MON_11AM), t.q(s))).gather_prompt.text).toMatch(/^Sorry, we did not get a valid input\. Please try again\. Welcome to Single Key Advisory/);
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" }))).select).toBe("dial");
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers).toEqual([PHONES.Jinofer]);
  });

  it("keeps the rest of the call in English: sticky offer, connecting and voicemail", async () => {
    const t = await setupLive();
    await t.store.update("team_members", t.member("Hiren").id, { extension: "205" });
    await withGstSticky(t);
    const s = t.sid();
    const now = t.ctx(at(MON_11AM, 24));
    await Flow.start(now, t.q(s));
    await Flow.input(now, t.q(s, { digits: "0" }));
    expect((await Flow.input(now, t.q(s, { digits: "6" }))).select).toBe("sticky");
    expect((await Flow.gather(now, t.q(s))).gather_prompt.text).toBe("For G S T, you last spoke with Hiren. Press 1 to talk to Hiren, or press 2 for our C R M team.");
    await Flow.input(now, t.q(s, { digits: "1" }));
    expect(await Flow.prompt(now, t.q(s))).toBe("Connecting you to Hiren. Next time, dial extension 2 0 5 followed by hash to reach Hiren directly.");

    await Flow.connect(now, t.q(s));
    await Flow.connect(now, t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100002" }));
    await Flow.connect(now, t.q(s, { DialCallStatus: "busy", DialWhomNumber: "09811100001" }));
    expect(await Flow.prompt(now, t.q(s))).toBe("Our team is busy right now. We will call you back shortly.");
  });

  it("an empty English option turns the feature off: 0 is a wrong key again", async () => {
    const t = await setupLive();
    const { loadRoutingConfig } = await import("@/lib/routing/department.service");
    const prompts = (await loadRoutingConfig(t.store)).prompts;
    await t.store.insert("routing_config", { key: "prompts", value: { ...prompts, language_option: "" } });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    expect((await Flow.gather(t.ctx(MON_11AM), t.q(s))).gather_prompt.text).not.toContain("English");
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "0" }));
    expect((await Flow.gather(t.ctx(MON_11AM), t.q(s))).gather_prompt.text).toMatch(/^Maaf kijiye/);
  });

  it("the simulator's menu prompt includes the English option", async () => {
    const t = await setupLive();
    const step = await E.startInbound(t.ctx(MON_11AM), { from: "+919909022001" });
    expect(step.prompt).toMatch(/^For English, press 0\. Single Key Advisory/);
    const en = await E.handleInput(t.ctx(MON_11AM), step.callId, "0");
    expect(en).toMatchObject({ state: "greeting" });
    expect(en.prompt).toMatch(/^Welcome to Single Key Advisory/);
  });
});

describe("menu as a message (2026-12-04)", () => {
  const ENV = ["EXOTEL_MENU_VIA_GREETING", "APP_BASE_URL"] as const;
  const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  const on = () => { process.env.EXOTEL_MENU_VIA_GREETING = "on"; process.env.APP_BASE_URL = "https://telecrm.example.com"; };
  const restore = () => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } };

  it("the Greeting speaks the welcome and menu; the Gather only beeps and collects the key", async () => {
    on();
    try {
      const t = await setupLive();
      const s = t.sid();
      await Flow.start(t.ctx(MON_11AM), t.q(s));
      const said = await Flow.prompt(t.ctx(MON_11AM), t.q(s));
      expect(said).toMatch(/^Namaste Tapovan Impex ji! Yeh call record ki ja rahi hai. For English, press 0. Single Key Advisory mein aapka swagat hai/);
      const g = await Flow.gather(t.ctx(MON_11AM), t.q(s));
      expect(g.gather_prompt).toEqual({ audio_url: "https://telecrm.example.com/api/exotel/beep.wav" });
      expect(g.repeat_gather_prompt).toEqual(g.gather_prompt);
      expect(g).toMatchObject({ max_input_digits: 7, finish_on_key: "#", input_timeout: 8 });
      // a wrong key: the Greeting says the re-prompt and menu, without the welcome
      await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "99" }));
      expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).toMatch(/^Maaf kijiye/);
      // keys still route as before
      expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" }))).select).toBe("dial");
      expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).not.toMatch(/swagat/); // now the connecting message
    } finally { restore(); }
  });

  it("is off without the switch or without an https address", async () => {
    const { menuViaGreeting, beepWav } = await import("@/lib/telephony/beep");
    expect(menuViaGreeting({ EXOTEL_MENU_VIA_GREETING: "on", APP_BASE_URL: "https://x.example.com" })).toBe(true);
    expect(menuViaGreeting({ EXOTEL_MENU_VIA_GREETING: "on" })).toBe(false);
    expect(menuViaGreeting({ APP_BASE_URL: "https://x.example.com" })).toBe(false);
    const b = beepWav();
    expect(b.toString("ascii", 0, 4)).toBe("RIFF");
    expect(b.readUInt32LE(24)).toBe(8000);
  });
});

describe("say: Greeting words in the natural voice (2026-12-04)", () => {
  it("plays the connecting message sentence by sentence, once, and continues", async () => {
    const t = await setupLive();
    await t.store.update("team_members", t.member("Jinofer").id, { extension: "13" });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "1" })); // CRM desk -> ringing Jinofer
    const asked: string[][] = [];
    const r = await Flow.say(t.ctx(MON_11AM), t.q(s), { voice: async (parts) => { asked.push(parts); return "https://x.example/api/exotel/voice/a.wav"; } });
    expect(asked[0]).toEqual(["Aapko Jinofer se connect kiya ja raha hai.", "Agli baar seedha Jinofer se baat karne ke liye extension 1 3 ke baad hash dabaiye."]);
    expect(r).toMatchObject({ gather_prompt: { audio_url: "https://x.example/api/exotel/voice/a.wav" }, max_input_digits: 1, input_timeout: 1, repeat_menu: 0 });
    const fallback = await Flow.say(t.ctx(MON_11AM), t.q(s), { voice: async () => null });
    expect(fallback.gather_prompt.text).toMatch(/^Aapko Jinofer se connect/);
  });
  it("splits sentences", () => {
    expect(Flow.splitSentences("One. Two? Three! Four")).toEqual(["One.", "Two?", "Three!", "Four"]);
    expect(Flow.splitSentences("  ")).toEqual([]);
  });
});

describe("natural voice in the Gather (2026-12-02)", () => {
  it("plays the WAV when every sentence is ready, else Exotel reads the text", async () => {
    const t = await setupLive();
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const asked: string[][] = [];
    const ready = await Flow.gather(t.ctx(MON_11AM), t.q(s), { voice: async (parts) => { asked.push(parts); return `https://x.example/api/exotel/voice/${parts.length}.wav`; } });
    expect(ready.gather_prompt).toEqual({ audio_url: "https://x.example/api/exotel/voice/3.wav" }); // welcome, notice, menu
    expect(ready.repeat_gather_prompt).toEqual({ audio_url: "https://x.example/api/exotel/voice/2.wav" }); // re-prompt, menu
    expect(asked[0][0]).toBe("Namaste Tapovan Impex ji!");
    expect(asked[0][2]).toContain("M I S"); // short forms still spelled out
    const notReady = await Flow.gather(t.ctx(MON_11AM), t.q(s), { voice: async (parts) => (parts.length === 2 ? null : "https://x.example/a.wav") });
    expect(notReady.gather_prompt.text).toMatch(/^Namaste Tapovan Impex ji!/);
    expect(notReady.repeat_gather_prompt.text).toBeTruthy();
  });
});

describe("sticky agent offered before the menu (2026-12-02)", () => {
  it("the Gather reads the offer (one key, after the welcome); after 2 the menu without the welcome", async () => {
    const t = await setupLive();
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    const call = await t.callOf(s);
    const [session] = await t.store.list<CallSession>("call_sessions", { eq: { call_id: call.id } });
    await t.store.update("call_sessions", session.id, { context: { ...session.context, lastOffer: { agentId: t.member("Shruti").id } } });
    const offer = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    expect(offer.gather_prompt.text).toBe("Namaste Tapovan Impex ji! Yeh call record ki ja rahi hai. For English, press 0. Pichhli baar aapki baat Shruti se hui thi. Shruti se baat karne ke liye 1 dabaiye. Baaki options ke liye 2 dabaiye.");
    expect(offer).toMatchObject({ max_input_digits: 7, finish_on_key: "#" }); // an extension can be typed here too (2026-12-04)
    expect((await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: "2" }))).select).toBe("menu");
    const menu = await Flow.gather(t.ctx(MON_11AM), t.q(s));
    // the language option was in the offer: the menu after it leaves it out (said once per call, 2026-12-04)
    expect(menu.gather_prompt.text).toMatch(/^Single Key Advisory mein aapka swagat hai/);
    expect(offer.repeat_menu).toBe(0); // the offer is said once, not repeated
  });
});

describe("Exotel click-to-call status callbacks", () => {
  it("answered + terminal events close the call with talk time and feed key 2", async () => {
    const t = await setupLive();
    const call = await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: "99090 22001" });
    expect(call).toMatchObject({ status: "connecting", provider_call_id: "CA-out-1", is_simulated: false });
    expect(t.live.placed).toEqual([{ agent: "Shruti", to: "+919909022001" }]);

    await Flow.outboundStatus(t.ctx(at(MON_11AM, 0.01)), { CallSid: "CA-out-1", EventType: "answered", Status: "in-progress", CustomField: call.id });
    const done = await Flow.outboundStatus(t.ctx(at(MON_11AM, 0.02)), {
      CallSid: "CA-out-1", EventType: "terminal", Status: "completed", ConversationDuration: "30", CustomField: call.id,
      RecordingUrl: "https://recordings.exotel.com/out1.mp3",
    });
    expect(done.status).toBe("completed");
    expect(done.duration_sec).toBeGreaterThan(0);

    // client calls back: offered Shruti (last spoke with, no sticky agent); 2 = the menu, then key 2 -> Shruti
    const s = t.sid();
    await Flow.start(t.ctx(at(MON_11AM, 2)), t.q(s));
    const offer = await Flow.gather(t.ctx(at(MON_11AM, 2)), t.q(s));
    expect(offer.gather_prompt.text).toContain("Pichhli baar aapki baat Shruti se hui thi");
    expect(offer.max_input_digits).toBe(7);
    expect((await Flow.input(t.ctx(at(MON_11AM, 2)), t.q(s, { digits: "2" }))).select).toBe("menu");
    await Flow.input(t.ctx(at(MON_11AM, 2)), t.q(s, { digits: "2" }));
    expect((await Flow.connect(t.ctx(at(MON_11AM, 2)), t.q(s))).destination.numbers).toEqual([PHONES.Shruti]);
  });

  it("a missed outbound call is closed as no_answer", async () => {
    const t = await setupLive();
    const call = await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Hiren").id, to: "+919909022001" });
    const done = await Flow.outboundStatus(t.ctx(MON_11AM), { CallSid: "CA-out-1", Status: "no-answer", EventType: "terminal" });
    expect(done).toMatchObject({ id: call.id, status: "no_answer" });
    expect(done.ended_at).not.toBeNull();
    expect(done.answered_at ?? null).toBeNull();
  });

  it("refuses to call when the agent has no mobile number", async () => {
    const t = await setupLive();
    await expect(E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Komal").id, to: "+919909022001" })).rejects.toThrow(/mobile number for Komal/);
  });

  it("a provider error leaves the call closed as failed", async () => {
    const t = await setupLive();
    t.live.placeOutbound = async () => { throw new Error("Your account is not yet KYC compliant"); };
    await expect(E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Hiren").id, to: "+919909022001" })).rejects.toThrow(/KYC/);
    const [call] = await t.store.list<Call>("calls");
    expect(call).toMatchObject({ status: "failed" });
    expect(call.ended_at).not.toBeNull();
  });
});

describe("simulator on the live database", () => {
  it("simulated history never sets a real caller's sticky or missed-call agent", async () => {
    const t = await setupLive();
    const sim = new SimulationProvider();
    const simCtx = (now: Date): EngineCtx => ({ store: t.store, provider: sim, now });
    // simulated: Hiren calls the client, and Hiren answers a simulated GST call
    await E.placeOutbound(simCtx(MON_11AM), { agentId: t.member("Hiren").id, to: "+919909022001", result: "no_answer" });
    const st = await E.startInbound(simCtx(MON_11AM), { from: "+919909022001" });
    await E.handleInput(simCtx(MON_11AM), st.callId, "6");
    await E.handleDialResult(simCtx(MON_11AM), st.callId, "answered");
    await E.transferCall(simCtx(MON_11AM), { callId: st.callId, fromMemberId: null, toMemberId: t.member("Hiren").id, result: "answered" });

    // real call: neither key 2 nor key 6 may use the simulated history
    const s1 = t.sid();
    await Flow.start(t.ctx(at(MON_11AM, 1)), t.q(s1));
    expect((await Flow.input(t.ctx(at(MON_11AM, 1)), t.q(s1, { digits: "2" }))).step.agent?.name).toBe("Jinofer");
    const s2 = t.sid();
    await Flow.start(t.ctx(at(MON_11AM, 1)), t.q(s2));
    expect((await Flow.input(t.ctx(at(MON_11AM, 1)), t.q(s2, { digits: "6" }))).select).toBe("dial"); // no sticky offer
  });
});

describe("webhook authentication", () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it("accepts the token in the URL, rejects a wrong one, and refuses when no secret is configured", () => {
    process.env.TELEPHONY_WEBHOOK_SECRET = "s3cret-value";
    expect(() => assertWebhook(new Request("https://app.test/api/exotel/flow/start?token=s3cret-value"))).not.toThrow();
    expect(() => assertWebhook(new Request("https://app.test/api/exotel/flow/start?token=nope"))).toThrow(/authentication failed/);
    expect(() => assertWebhook(new Request("https://app.test/x", { headers: { "x-webhook-secret": "s3cret-value" } }))).not.toThrow();
    delete process.env.TELEPHONY_WEBHOOK_SECRET;
    expect(() => assertWebhook(new Request("https://app.test/x?token=s3cret-value"))).toThrow(/not set/);
  });

  it("builds callback URLs only for an https base", () => {
    process.env.TELEPHONY_WEBHOOK_SECRET = "a b";
    process.env.APP_BASE_URL = "https://telecrm.example.com/";
    expect(webhookUrl("/api/exotel/status")).toBe("https://telecrm.example.com/api/exotel/status?token=a%20b");
    process.env.APP_BASE_URL = "http://insecure.example.com";
    expect(() => webhookUrl("/api/exotel/status")).toThrow(/https/);
  });
});

describe("Exotel parameters", () => {
  it("uses the answered leg's talk time, not the ring-inclusive dial duration", () => {
    const legs = { DialCallDuration: "50", "Legs[0][OnCallDuration]": "0", "Legs[1][OnCallDuration]": "41" } as Flow.ExotelParams;
    expect(Flow.talkSeconds(legs)).toBe(41);
    expect(Flow.talkSeconds({ DialCallDuration: "50" })).toBe(50);
    expect(Flow.talkSeconds({})).toBe(0);
  });

  it("strips Exotel's quotes and the # key from digits", () => {
    expect(Flow.cleanDigits('"6"')).toBe("6");
    expect(Flow.cleanDigits('"205#"')).toBe("205");
    expect(Flow.cleanDigits(undefined)).toBe("");
  });
});

describe("missed ring: the caller hears who the call goes to before the next ring (2026-12-01)", () => {
  afterEach(() => { delete process.env.EXOTEL_ANNOUNCE_REDIRECT; });

  async function missedHiren(t: Awaited<ReturnType<typeof setupLive>>) {
    await t.store.update("team_members", t.member("Hiren").id, { extension: "205" });
    const s = t.sid();
    await Flow.start(t.ctx(MON_11AM), t.q(s));
    await Flow.input(t.ctx(MON_11AM), t.q(s, { digits: '"205#"' }));
    expect((await Flow.connect(t.ctx(MON_11AM), t.q(s))).destination.numbers).toEqual([PHONES.Hiren]);
    return { s, c: await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100002" })) };
  }

  it("on: stops the Connect, the Greeting names Hiren and Jinofer, redial rings Jinofer in the next Connect", async () => {
    process.env.EXOTEL_ANNOUNCE_REDIRECT = "on";
    const t = await setupLive();
    const { s, c } = await missedHiren(t);
    // the same number again: Exotel stops and takes "if nobody answers"
    expect(c.destination.numbers).toEqual([PHONES.Hiren]);
    expect(c.start_call_playback).toBeUndefined();
    const said = await Flow.prompt(t.ctx(MON_11AM), t.q(s));
    expect(said).toMatch(/^Hiren अभी कॉल का जवाब नहीं दे रहे हैं।.*Jinofer/);
    expect(await Flow.redial(t.ctx(MON_11AM), t.q(s))).toEqual({ dial: true });
    // the next Connect: Jinofer, no second announcement
    const next = await Flow.connect(t.ctx(MON_11AM), t.q(s));
    expect(next.destination.numbers).toEqual([PHONES.Jinofer]);
    expect(next.start_call_playback).toBeUndefined();
    // Jinofer misses too: announced once already, so the old way (same number = stop) -> voicemail
    const after = await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100001" }));
    expect(after.destination.numbers).toEqual([PHONES.Jinofer]);
    const r = await Flow.redial(t.ctx(MON_11AM), t.q(s));
    expect(r.dial).toBe(false);
    expect((await t.callOf(s)).status).toBe("voicemail");
    expect(await t.store.list<Reminder>("reminders", { eq: { call_id: (await t.callOf(s)).id } })).toHaveLength(1);
  });

  it("the next Connect's first fetch repeats the old 'no-answer': it must still ring the announced person (Sakshi bug, 2026-12-04)", async () => {
    process.env.EXOTEL_ANNOUNCE_REDIRECT = "on";
    const t = await setupLive();
    const { s } = await missedHiren(t);
    expect(await Flow.prompt(t.ctx(MON_11AM), t.q(s))).toMatch(/Jinofer/); // "… transferred to Jinofer"
    await Flow.redial(t.ctx(MON_11AM), t.q(s));
    // Exotel's first fetch of the redial Connect still carries Hiren's result
    const next = await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100002" }));
    expect(next.destination.numbers).toEqual([PHONES.Jinofer]);
    const trail = (await t.store.list<CallSession>("call_sessions", { eq: { call_id: (await t.callOf(s)).id } }))[0].context.trail!.join(" | ");
    expect(trail).not.toContain("Jinofer: no answer");
    // Jinofer's own miss does count
    await Flow.connect(t.ctx(MON_11AM), t.q(s, { DialCallStatus: "no-answer", DialWhomNumber: "09811100001" }));
    const trail2 = (await t.store.list<CallSession>("call_sessions", { eq: { call_id: (await t.callOf(s)).id } }))[0].context.trail!.join(" | ");
    expect(trail2).toContain("Jinofer: no answer");
  });

  it("off (default): re-dials inside the Connect and plays the message when the next person answers", async () => {
    const t = await setupLive();
    const { c } = await missedHiren(t);
    expect(c.destination.numbers).toEqual([PHONES.Jinofer]);
    expect(c.start_call_playback?.value).toMatch(/Hiren.*Jinofer/);
  });
});
