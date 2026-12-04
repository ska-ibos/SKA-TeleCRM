import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import { holdQueueSchema, routingConfigSchema } from "@/lib/validations";
import { DEFAULT_HOLD_PROMPT, DEFAULT_ROUTING_CONFIG, type HoldQueue } from "@/lib/constants";
import type { Call } from "@/types";
import { MON_11AM, setup } from "../helpers";
import { holdToneWav } from "@/lib/telephony/hold-tone";

/** Hold queue + hold music (2026-11-27): nobody on the CRM desk free -> hold, ring the desk again, then voicemail. */
type T = Awaited<ReturnType<typeof setup>>;
const setHold = async (t: T, p: Partial<HoldQueue>) => {
  const value = { ...DEFAULT_ROUTING_CONFIG.hold_queue, ...p };
  if (await t.store.get("routing_config", "hold_queue")) await t.store.update("routing_config", "hold_queue", { value });
  else await t.store.insert("routing_config", { key: "hold_queue", value });
};
const later = (s: number) => new Date(MON_11AM.getTime() + s * 1000);
/** Jinofer + Komal on the CRM desk. */
const twoDesk = async () => {
  const t = await setup();
  await t.store.update("team_members", t.member("Komal").id, { is_crm_desk: true });
  return t;
};

describe("hold queue", () => {
  it("everyone on the desk busy: the caller is told to hold and the desk is still rung", async () => {
    const t = await twoDesk();
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "1");
    expect(r.action).toBe("dial");
    expect(["Jinofer", "Komal"]).toContain(r.agent?.name);
    expect(r.prompt).toBe(DEFAULT_HOLD_PROMPT); // instead of "Aapko … se connect …"
    expect(r.trail.at(-1)).toMatch(/hold queue \(up to 120 s\).*hold ring 1/);
    expect((await t.store.get<Call>("calls", s.callId))!.status).toBe("queued");
  });

  it("rings the desk in turn, never the same person twice in a row, and prefers whoever became free", async () => {
    const t = await twoDesk();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    await E.handleInput(t.ctx(MON_11AM), s.callId, "1"); // Jinofer
    expect((await E.handleDialResult(t.ctx(later(30)), s.callId, "no_answer")).agent?.name).toBe("Komal");
    const h1 = await E.handleDialResult(t.ctx(later(60)), s.callId, "no_answer"); // desk round over -> hold
    expect(h1).toMatchObject({ action: "dial", agent: { name: "Jinofer" } });
    expect(h1.trail.at(-1)).toContain("hold ring 1");
    const h2 = await E.handleDialResult(t.ctx(later(70)), s.callId, "busy");
    expect(h2.agent?.name).toBe("Komal");
    await t.setStatus("Komal", "busy");
    const h3 = await E.handleDialResult(t.ctx(later(80)), s.callId, "busy");
    expect(h3.agent?.name).toBe("Jinofer"); // round robin; Komal was just rung anyway
  });

  it("someone answers while on hold: normal answered call", async () => {
    const t = await twoDesk();
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "1");
    const a = await E.handleDialResult(t.ctx(later(40)), s.callId, "answered");
    expect(a).toMatchObject({ action: "connected", agent: { name: r.agent!.name } });
    expect((await t.store.get<Call>("calls", s.callId))!.status).toBe("answered");
  });

  it("ends in voicemail after the longest hold", async () => {
    const t = await twoDesk();
    await setHold(t, { max_wait_sec: 60 });
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    await E.handleInput(t.ctx(MON_11AM), s.callId, "1");
    expect((await E.handleDialResult(t.ctx(later(30)), s.callId, "no_answer")).action).toBe("dial");
    const v = await E.handleDialResult(t.ctx(later(61)), s.callId, "no_answer");
    expect(v.action).toBe("voicemail");
    expect(v.trail.at(-1)).toMatch(/on hold 61 s \(2 rings\), nobody free -> voicemail/);
    expect((await t.store.list("reminders", { eq: { call_id: s.callId } }))).toHaveLength(1);
  });

  it("numbers that fail at once cannot loop: at most one ring per 20 s of hold", async () => {
    const t = await twoDesk();
    await setHold(t, { max_wait_sec: 60 }); // 3 rings
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    await E.handleInput(t.ctx(MON_11AM), s.callId, "1");
    let r = await E.handleDialResult(t.ctx(later(1)), s.callId, "failed");
    r = await E.handleDialResult(t.ctx(later(2)), s.callId, "failed");
    expect(r.action).toBe("dial");
    r = await E.handleDialResult(t.ctx(later(3)), s.callId, "failed");
    expect(r.action).toBe("voicemail");
    expect(E.holdRingLimit(120)).toBe(6);
    expect(E.holdRingLimit(30)).toBe(2);
  });

  it("Offline desk members are never rung; a one-person desk is held only if not just rung", async () => {
    const t = await setup(); // desk = Jinofer only
    await t.setStatus("Jinofer", "offline");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect((await E.handleInput(t.ctx(MON_11AM), s.callId, "1")).action).toBe("voicemail");

    await t.setStatus("Jinofer", "busy"); // busy (maybe on a call): rung once on hold
    const s2 = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect((await E.handleInput(t.ctx(MON_11AM), s2.callId, "1")).agent?.name).toBe("Jinofer");
    // Exotel stops when the same number comes back twice, so no second hold ring to Jinofer
    expect((await E.handleDialResult(t.ctx(later(30)), s2.callId, "no_answer")).action).toBe("voicemail");
  });

  it("is off: straight to voicemail; the hold message can be left empty", async () => {
    const t = await twoDesk();
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    await setHold(t, { enabled: false });
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect((await E.handleInput(t.ctx(MON_11AM), s.callId, "1")).action).toBe("voicemail");

    await setHold(t, { enabled: true });
    const { setPrompts } = await import("../helpers");
    await setPrompts(t.store, { hold: "" });
    const s2 = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s2.callId, "1");
    expect(r.action).toBe("dial");
    expect(r.prompt).toBeUndefined(); // music only
  });

  it("busy extension + busy desk: 'not available' then the hold message", async () => {
    const t = await twoDesk();
    await t.store.update("team_members", t.member("Hiren").id, { extension: "205", status: "busy" });
    await t.setStatus("Jinofer", "busy");
    await t.setStatus("Komal", "busy");
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "205");
    expect(r.prompt).toMatch(/^Hiren अभी दूसरी कॉल पर व्यस्त हैं।.*कृपया लाइन पर बने रहिए। Hamari team ke sabhi sadasya/);
  });
});

describe("hold music (Exotel Connect music_on_hold)", () => {
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async () => ({ providerCallId: "x" }),
  };

  it("TeleCRM tone (default): Exotel fetches our own WAV from APP_BASE_URL", () => {
    expect(DEFAULT_ROUTING_CONFIG.hold_queue.music).toBe("telecrm");
    expect(Flow.musicOnHold({ music: "telecrm", music_url: "" }, " https://abc.trycloudflare.com/ "))
      .toEqual({ type: "custom_tone", value: "https://abc.trycloudflare.com/api/exotel/hold-tone.wav" });
    // no public https address: Exotel's own music, never a broken link
    expect(Flow.musicOnHold({ music: "telecrm", music_url: "" }, "http://localhost:3000")).toEqual({ type: "default_tone" });
    expect(Flow.musicOnHold({ music: "telecrm", music_url: "" }, "")).toEqual({ type: "default_tone" });
  });

  it("the tone is an 8 kHz mono 16-bit WAV, never silent, at a calm level, and is served publicly", async () => {
    const wav = holdToneWav();
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)]).toEqual([1, 1, 8000, 16]);
    const samples = (wav.length - 44) / 2;
    expect(samples / 8000).toBe(16);
    // loud enough in every second (no silent gap), never louder than 40 % of full scale
    let peak = 0;
    for (let s = 0; s < 16; s++) {
      let sum = 0;
      for (let i = 0; i < 8000; i++) { const v = wav.readInt16LE(44 + (s * 8000 + i) * 2) / 32767; sum += v * v; peak = Math.max(peak, Math.abs(v)); }
      expect(Math.sqrt(sum / 8000)).toBeGreaterThan(0.02);
    }
    expect(peak).toBeLessThanOrEqual(0.41);
    expect(holdToneWav()).toBe(wav); // built once
    const { GET, HEAD } = await import("@/app/api/exotel/hold-tone.wav/route");
    const res = GET();
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(Buffer.from(await res.arrayBuffer()).equals(wav)).toBe(true);
    expect(HEAD().headers.get("content-length")).toBe(String(wav.length));
  });

  it("maps the setting", () => {
    expect(Flow.musicOnHold({ music: "default", music_url: "" })).toEqual({ type: "default_tone" });
    expect(Flow.musicOnHold({ music: "ringtone", music_url: "" })).toEqual({ type: "operator_tone" });
    expect(Flow.musicOnHold({ music: "custom", music_url: "https://cdn.example.com/hold.wav" })).toEqual({ type: "custom_tone", value: "https://cdn.example.com/hold.wav" });
    // a broken custom link never reaches Exotel (its fallback would cut the call)
    expect(Flow.musicOnHold({ music: "custom", music_url: "http://cdn.example.com/hold.wav" })).toEqual({ type: "default_tone" });
    expect(Flow.musicOnHold({ music: "custom", music_url: "" })).toEqual({ type: "default_tone" });
  });

  it("is sent with every Connect answer, and hold rings go out through Exotel", async () => {
    const t = await setup();
    const ctx = (now: Date): EngineCtx => ({ store: t.store, provider: live, now });
    await t.store.update("team_members", t.member("Jinofer").id, { phone: "+919811100001", status: "busy" });
    await t.store.update("team_members", t.member("Komal").id, { phone: "+919811100002", is_crm_desk: true, status: "busy" });
    await setHold(t, { music: "ringtone" });
    const q = { CallSid: "CA-h1", CallFrom: "09800000001" };
    await Flow.start(ctx(MON_11AM), q);
    await Flow.input(ctx(MON_11AM), { ...q, digits: "1" });
    expect(await Flow.prompt(ctx(MON_11AM), q)).toBe(DEFAULT_HOLD_PROMPT);
    const c1 = await Flow.connect(ctx(MON_11AM), q);
    expect(c1.music_on_hold).toEqual({ type: "operator_tone" });
    expect(c1.destination.numbers).toHaveLength(1);
    const c2 = await Flow.connect(ctx(later(30)), { ...q, DialCallStatus: "no-answer", DialWhomNumber: c1.destination.numbers[0] });
    expect(c2.destination.numbers).toHaveLength(1);
    expect(c2.destination.numbers[0]).not.toBe(c1.destination.numbers[0]); // different number, so Exotel keeps going
  });
});

describe("hold queue settings validation", () => {
  const ok = (p: Partial<HoldQueue>) => holdQueueSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG.hold_queue, ...p }).success;
  it("checks the wait and the music link", () => {
    expect(ok({})).toBe(true);
    expect(ok({ max_wait_sec: 29 })).toBe(false);
    expect(ok({ max_wait_sec: 601 })).toBe(false);
    expect(ok({ max_wait_sec: 90.5 })).toBe(false);
    expect(ok({ music: "custom", music_url: "" })).toBe(false);
    expect(ok({ music: "custom", music_url: "http://x.com/a.wav" })).toBe(false);
    expect(ok({ music: "custom", music_url: "https://x.com/a.ogg" })).toBe(false);
    expect(ok({ music: "custom", music_url: "not a link" })).toBe(false);
    expect(ok({ music: "custom", music_url: "https://x.com/music/hold.MP3" })).toBe(true);
    expect(ok({ music: "loud" as HoldQueue["music"] })).toBe(false);
  });
  it("older settings get the defaults; the hold message allows no placeholders", () => {
    const { hold_queue: _h, ...old } = DEFAULT_ROUTING_CONFIG;
    expect(routingConfigSchema.parse(old).hold_queue).toEqual(DEFAULT_ROUTING_CONFIG.hold_queue);
    const withHold = (hold: string) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...DEFAULT_ROUTING_CONFIG.prompts, hold } }).success;
    expect(withHold("Please hold.")).toBe(true);
    expect(withHold("")).toBe(true);
    expect(withHold("{name} is busy")).toBe(false);
    expect(withHold("x".repeat(301))).toBe(false);
  });
});
