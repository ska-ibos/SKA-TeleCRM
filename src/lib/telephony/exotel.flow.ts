import type { Call, CallSession, CallTransfer, Client, DialResult, RouteStep, TeamMember } from "@/types";
import { AppError, isConflict } from "../data/types";
import { normalizePhone } from "../utils/phone";
import { getCrmDeskMembers, loadRoutingConfig, peekRoutingConfig } from "../routing/department.service";
import { callLanguage, mainLanguage, promptsFor, type HoldQueue } from "../constants";
import * as Engine from "../routing/routing.engine";
import { holdToneUrl } from "./hold-tone";
import { speakable } from "../utils/speech";
import { cachedVoiceUrl, clipsReady, prepareLater, voiceUrl } from "../voice/voice.service";
import { beepUrl, menuViaGreeting } from "./beep";
import type { EngineCtx } from "../routing/routing.engine";

/**
 * Exotel call-flow steps (App Bazaar), each answered from the routing engine.
 * The flow to build in Exotel is documented in docs/exotel-integration.md:
 *
 *   Passthru  start   -> Switchcase  {"select": "menu" | "voicemail"}
 *   Gather    gather  -> menu prompt (or sticky sub-prompt), digits collected by Exotel
 *   Passthru  input   -> Switchcase  {"select": "menu" | "sticky" | "dial" | "voicemail"}
 *   Greeting  prompt  -> "Connecting you to Hiren, extension 1 3" / voicemail / after-hours text
 *   Connect   connect -> {"destination": {"numbers": ["+91..."]}, ...} (re-fetched after a failed ring)
 *   Passthru  end     -> after the conversation: who answered + duration (seeds the sticky agent)
 *   Passthru  voicemail -> after the Voicemail applet: recording + callback reminder
 *
 * Client-first transfers (2026-11-30) run through the same flow: Exotel rings the client, then
 * starts this flow for that outbound call. start -> "dial", prompt -> "connecting you to <colleague>",
 * connect -> the colleague's mobile, end -> answered; if the colleague does not pick up, the
 * "nobody answers" branch says sorry and a callback reminder goes to the colleague.
 *
 * Exotel retries and parallel callbacks are safe: every step re-reads the call's state and,
 * when the state already moved on (409 from the engine), answers from the current state
 * instead of failing the call.
 */

/** Switchcase keywords. Create one case per keyword in the Exotel Switchcase applet. */
export type Select = "menu" | "sticky" | "dial" | "voicemail" | "ended";

/** Query/form parameters Exotel sends to applet URLs (names as documented by Exotel). */
export interface ExotelParams {
  CallSid?: string; From?: string; CallFrom?: string; To?: string; CallTo?: string;
  digits?: string; DialCallStatus?: string; DialWhomNumber?: string; DialCallDuration?: string;
  RecordingUrl?: string; CustomField?: string;
}

export function readParams(source: URLSearchParams): ExotelParams {
  const out: Record<string, string> = {};
  for (const [k, v] of source) if (v != null && out[k] === undefined) out[k] = v;
  return out as ExotelParams;
}

/**
 * Talk time of the answered leg. Exotel's DialCallDuration includes ringing, so prefer the
 * last leg's OnCallDuration (sent as Legs[i][OnCallDuration]) when present.
 */
export function talkSeconds(p: ExotelParams): number {
  const legs = Object.entries(p as Record<string, string>)
    .map(([k, v]) => [/^Legs\[(\d+)\]\[OnCallDuration\]$/.exec(k)?.[1], v] as const)
    .filter(([i]) => i !== undefined)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const last = legs.length ? Number(legs[legs.length - 1][1]) : NaN;
  const secs = Number.isFinite(last) ? last : Number(p.DialCallDuration);
  return Number.isFinite(secs) && secs > 0 ? Math.round(secs) : 0;
}

/** Exotel wraps Gather digits in double quotes ("\"6\""); keep digits only. */
export const cleanDigits = (raw: string | undefined) => (raw ?? "").replace(/[^0-9]/g, "");

/** Gather settings (Exotel's documented defaults are used for anything not set). */
export const GATHER = {
  /** extensions are 2-6 digits followed by #; a single menu key ends after this pause */
  inputTimeoutSec: 4,
  maxDigits: 7, // 6-digit extension + "#" margin
  repeatMenu: 1,
} as const;

const DIAL_FAILURES: Record<string, DialResult> = { busy: "busy", "no-answer": "no_answer", failed: "failed", canceled: "no_answer" };

async function findCall(ctx: EngineCtx, sid: string): Promise<Call | null> {
  const [call] = await ctx.store.list<Call>("calls", { eq: { provider: ctx.provider.name, provider_call_id: sid }, limit: 1 });
  return call ?? null;
}
async function sessionOf(ctx: EngineCtx, callId: string): Promise<CallSession | null> {
  const [s] = await ctx.store.list<CallSession>("call_sessions", { eq: { call_id: callId }, limit: 1 });
  return s ?? null;
}
const requireSid = (p: ExotelParams) => {
  if (!p.CallSid) throw new AppError(400, "bad_request", "CallSid is missing");
  return p.CallSid;
};

/** The call for this CallSid, registering it if Exotel reached a later applet first (start passthru skipped/failed). */
async function ensureCall(ctx: EngineCtx, p: ExotelParams): Promise<Call> {
  const sid = requireSid(p);
  const existing = await findCall(ctx, sid);
  if (existing) return existing;
  // a client-first transfer call whose Sid was not saved yet: our call id travels in CustomField
  if (p.CustomField && /^[0-9a-f-]{36}$/i.test(p.CustomField)) {
    const ours = await ctx.store.get<Call>("calls", p.CustomField).catch(() => null);
    if (ours && Engine.isClientFirstLeg(ours) && (!ours.provider_call_id || ours.provider_call_id === sid)) {
      return ours.provider_call_id ? ours : ctx.store.update<Call>("calls", ours.id, { provider_call_id: sid });
    }
  }
  const from = p.CallFrom ?? p.From;
  if (!from) throw new AppError(400, "bad_request", "Caller number (CallFrom/From) is missing");
  const step = await Engine.startInbound(ctx, { from, providerCallId: sid });
  return (await ctx.store.get<Call>("calls", step.callId))!;
}

/** Run an engine transition; if a duplicate/racing callback already moved the call on, answer from the current state. */
async function transition(ctx: EngineCtx, callId: string, fn: () => Promise<RouteStep>): Promise<RouteStep> {
  try {
    return await fn();
  } catch (e) {
    if (isConflict(e)) return Engine.currentStep(ctx, callId);
    throw e;
  }
}

export function selectFor(step: Pick<RouteStep, "state">): Select {
  switch (step.state) {
    case "greeting": return "menu";
    case "sticky_offer": return "sticky";
    case "dialing": case "connected": return "dial";
    case "voicemail": return "voicemail";
    default: return "ended";
  }
}

/* ---------------- client-first transfer leg ---------------- */

/** What the client hears on a client-first transfer, in the line's main language. */
export function transferText(kind: "connecting" | "sorry", name: string, lang: "hi" | "en"): string {
  if (lang === "hi") {
    return kind === "connecting"
      ? `नमस्ते, सिंगल की एडवाइज़री से। आपको ${name} से जोड़ा जा रहा है। कृपया लाइन पर बने रहिए।`
      : `माफ़ कीजिए, ${name} अभी कॉल नहीं ले पाए। हम आपको जल्द ही कॉल करेंगे। धन्यवाद।`;
  }
  return kind === "connecting"
    ? `Hello from Single Key Advisory. We are connecting you to ${name}. Please stay on the line.`
    : `Sorry, ${name} could not take the call right now. We will call you back shortly. Thank you.`;
}

async function legColleague(ctx: EngineCtx, call: Call): Promise<TeamMember | null> {
  return call.initiated_by ? ctx.store.get<TeamMember>("team_members", call.initiated_by) : null;
}

async function legPrompt(ctx: EngineCtx, call: Call): Promise<string> {
  const cfg = await loadRoutingConfig(ctx.store);
  const name = (await legColleague(ctx, call))?.full_name ?? "our team";
  return transferText(call.status === "connecting" ? "connecting" : "sorry", name, callLanguage(cfg.prompts, undefined));
}

/* ------------------------------------------------------------------ */

/** Passthru at the top of the flow: registers the call; after hours goes straight to voicemail. */
export async function start(ctx: EngineCtx, p: ExotelParams): Promise<{ select: Select; step?: RouteStep }> {
  const call = await ensureCall(ctx, p);
  if (Engine.isClientFirstLeg(call)) return { select: call.status === "connecting" ? "dial" : "ended" };
  const step = await Engine.currentStep(ctx, call.id);
  return { select: selectFor(step), step };
}

export interface GatherResponse {
  /** text Exotel reads, or (natural voice, 2026-12-02) a WAV it plays */
  gather_prompt: { text?: string; audio_url?: string };
  max_input_digits: number;
  finish_on_key: string;
  input_timeout: number;
  repeat_menu: number;
  repeat_gather_prompt: { text?: string; audio_url?: string };
}

/** Gather applet (dynamic URL): the main menu, or the sticky sub-menu when one was offered. */
export async function gather(ctx: EngineCtx, p: ExotelParams, opts: { voice?: (parts: string[]) => Promise<string | null> } = {}): Promise<GatherResponse> {
  const g = await gatherParts(ctx, p);
  const say = (parts: string[]) => speakable(parts.map((s) => s?.trim()).filter(Boolean).join(" "));
  // menu as a message (2026-12-04): the Greeting before this Gather already said it; just beep and listen
  if (menuViaGreeting()) {
    const beep = { audio_url: beepUrl()! };
    return {
      gather_prompt: beep, max_input_digits: g.oneKey ? 1 : GATHER.maxDigits, finish_on_key: g.oneKey ? "" : "#",
      input_timeout: 8, repeat_menu: GATHER.repeatMenu, repeat_gather_prompt: beep,
    };
  }
  const res: GatherResponse = {
    gather_prompt: { text: say(g.parts) },
    max_input_digits: g.oneKey ? 1 : GATHER.maxDigits, finish_on_key: g.oneKey ? "" : "#", input_timeout: g.oneKey ? 6 : GATHER.inputTimeoutSec,
    repeat_menu: g.noRepeat ? 0 : GATHER.repeatMenu, repeat_gather_prompt: { text: say(g.repeat) },
  };
  // natural voice (2026-12-02): the same words as a WAV, when its clips are ready; else the text above
  const voice = opts.voice ?? ((parts: string[]) => voiceUrl(parts));
  const clean = (parts: string[]) => parts.map((s) => speakable(s?.trim() ?? "")).filter(Boolean);
  // the welcome by name is new for each client: when its clip isn't ready, play the rest in the
  // natural voice now and make the welcome for this client's next call (2026-12-04)
  let parts = g.parts;
  if (!opts.voice && g.welcome && !(await clipsReady([speakable(g.welcome)]))) {
    await prepareLater([speakable(g.welcome)]);
    parts = g.parts.filter((x) => x !== g.welcome);
  }
  const [a, b] = await Promise.all([voice(clean(parts)), voice(clean(g.repeat))]);
  if (a && b) { res.gather_prompt = { audio_url: a }; res.repeat_gather_prompt = { audio_url: b }; }
  return res;
}

/** What the Gather says, as sentences (each becomes one voice clip), and whether one key is enough. */
/**
 * What the Gather says (2026-12-04: each thing once per call): the offer is not repeated, and
 * "press 0 for Hindi" is part of the first prompt only; later menus and every repeat leave it out
 * (key 0 still works).
 */
async function gatherParts(ctx: EngineCtx, p: ExotelParams): Promise<{ parts: string[]; repeat: string[]; oneKey: boolean; welcome?: string; noRepeat?: boolean }> {
  const call = await ensureCall(ctx, p);
  const session = await sessionOf(ctx, call.id);
  const step = await Engine.currentStep(ctx, call.id);
  const cfg = await loadRoutingConfig(ctx.store);
  if (session?.state === "sticky_offer") {
    const text = step.prompt ?? "Press 1 to connect to the person who assisted you, or press 2 for the CRM desk.";
    return { parts: [text], repeat: [text], oneKey: true };
  }
  const chosen = session?.context.language; // set once the caller pressed 0
  // "You last spoke with Harsh, press 1 … press 2" before the menu (2026-12-02): one key
  if (session && Engine.pendingOffer(session) && step.prompt) {
    const P0 = promptsFor(cfg.prompts, callLanguage(cfg.prompts, chosen));
    const client = !chosen && call.client_id ? await ctx.store.get<Client>("clients", call.client_id) : null;
    const welcome = client && P0.known_caller ? P0.known_caller.replaceAll("{name}", client.name) : "";
    // not one key only: an extension typed here ("12#") must reach the engine whole (2026-12-04)
    return { parts: [welcome, chosen ? "" : P0.recording_notice, step.prompt], repeat: [step.prompt], oneKey: false, welcome: welcome || undefined, noRepeat: true };
  }
  const P = promptsFor(cfg.prompts, callLanguage(cfg.prompts, chosen));
  const first = Engine.menuPrompt(cfg.prompts, chosen); // the first prompt of the call: language option + menu
  const menu = Engine.menuOnly(cfg.prompts, chosen); // every later menu and every repeat: the menu alone
  let parts: string[];
  if (session && session.attempts > 0) {
    parts = [P.reprompt, menu]; // after an invalid key: no welcome / recording notice again
  } else if (chosen || session?.context.lastOffer?.done) {
    parts = [menu]; // the caller just pressed 0 or answered the last-contact offer: welcome, notice and language option were already heard
  } else {
    const client = call.client_id ? await ctx.store.get<Client>("clients", call.client_id) : null;
    const welcome = client && P.known_caller ? P.known_caller.replaceAll("{name}", client.name) : "";
    parts = [welcome, P.recording_notice, first];
    return { parts, repeat: [P.reprompt, menu], oneKey: false, welcome: welcome || undefined };
  }
  return { parts, repeat: [P.reprompt, menu], oneKey: false };
}

/**
 * The menu as text from the cached settings, without the database (2026-12-04): what the Gather
 * answers when the database is too slow to answer within Exotel's limit, so the caller hears the
 * menu (in Exotel's voice) instead of the call failing.
 */
export function fallbackGather(): GatherResponse {
  const cfg = peekRoutingConfig();
  const P = promptsFor(cfg.prompts, mainLanguage(cfg.prompts));
  const parts = [P.recording_notice, Engine.menuPrompt(cfg.prompts, undefined)].map((t) => speakable(t?.trim() ?? "")).filter(Boolean);
  const repeat = [P.reprompt, Engine.menuOnly(cfg.prompts, undefined)].map((t) => speakable(t?.trim() ?? "")).filter(Boolean);
  // the natural voice from Vercel's cache (no database), else the text (2026-12-05)
  const a = cachedVoiceUrl(parts), b = cachedVoiceUrl(repeat);
  return {
    gather_prompt: a ? { audio_url: a } : { text: parts.join(" ") }, max_input_digits: GATHER.maxDigits, finish_on_key: "#",
    input_timeout: GATHER.inputTimeoutSec, repeat_menu: GATHER.repeatMenu, repeat_gather_prompt: b ? { audio_url: b } : { text: repeat.join(" ") },
  };
}
/** "Please stay on the line." in the call's main language (emergency answers, 2026-12-05). */
export const stayOnTheLine = (lang: "hi" | "en") => (lang === "hi" ? "कृपया लाइन पर बने रहिए।" : "Please stay on the line.");

/** What a message step answers when the database is too slow (2026-12-04): keep the caller on. */
export function fallbackSay(): GatherResponse {
  const lang = mainLanguage(peekRoutingConfig().prompts);
  const words = stayOnTheLine(lang);
  const audio = cachedVoiceUrl([words]);
  const said = audio ? { audio_url: audio } : { text: words };
  return { gather_prompt: said, max_input_digits: 1, finish_on_key: "", input_timeout: 1, repeat_menu: 0, repeat_gather_prompt: said };
}

/**
 * What the connect step answers when the database is too slow (2026-12-04): the first available
 * CRM desk member with a mobile, from the team list this server keeps (at most 1.5 s), so the
 * caller reaches a person instead of being dropped. No one found: no number (Exotel's
 * "nobody answers" branch, voicemail).
 */
export async function fallbackConnect(ctx: EngineCtx): Promise<ConnectResponse> {
  const cfg = peekRoutingConfig();
  let numbers: string[] = [];
  try {
    const desk = await Promise.race([getCrmDeskMembers(ctx.store), new Promise<TeamMember[]>((res) => setTimeout(() => res([]), 1500))]);
    const first = desk.find((m) => m.is_active && m.status === "available" && m.phone);
    if (first?.phone) numbers = [first.phone];
  } catch { /* nobody: voicemail branch */ }
  return { fetch_after_attempt: false, destination: { numbers }, record: true, recording_channels: "dual", max_ringing_duration: 30, max_conversation_duration: 3600, music_on_hold: musicOnHold(cfg.hold_queue) };
}

/** Passthru after each Gather: apply the keypress (menu key / extension / sticky choice). */
export async function input(ctx: EngineCtx, p: ExotelParams): Promise<{ select: Select; step: RouteStep }> {
  const call = await ensureCall(ctx, p);
  const session = await sessionOf(ctx, call.id);
  const digits = cleanDigits(p.digits);
  let step: RouteStep;
  if (session?.state === "greeting") step = await transition(ctx, call.id, () => Engine.handleInput(ctx, call.id, digits));
  else if (session?.state === "sticky_offer") step = await transition(ctx, call.id, () => Engine.handleStickyChoice(ctx, call.id, digits.slice(0, 1)));
  else step = await Engine.currentStep(ctx, call.id); // duplicate passthru: replay
  return { select: selectFor(step), step };
}

/**
 * Passthru on the Gather's "no input" exit: the caller pressed nothing, so ring the CRM desk.
 * (Exotel's editor rejects a second loop back to the Switchcase, so this exit continues
 * straight into its own Greeting -> Connect branch instead of re-prompting.)
 */
export async function noinput(ctx: EngineCtx, p: ExotelParams): Promise<{ select: Select; step: RouteStep }> {
  const call = await ensureCall(ctx, p);
  const step = await transition(ctx, call.id, () => Engine.handleNoInput(ctx, call.id));
  return { select: selectFor(step), step };
}

/** Greeting applet (dynamic text): what to say before ringing, before voicemail, or after hours. */
export async function prompt(ctx: EngineCtx, p: ExotelParams): Promise<string> {
  const call = await findCall(ctx, requireSid(p));
  if (!call) return "Please hold while we connect your call.";
  if (Engine.isClientFirstLeg(call)) return legPrompt(ctx, call);
  const step = await Engine.currentStep(ctx, call.id);
  // menu as a message (2026-12-04): this Greeting speaks the welcome / menu / offer, the Gather after it only beeps
  if ((step.state === "greeting" || step.state === "sticky_offer") && menuViaGreeting()) {
    const g = await gatherParts(ctx, p);
    return g.parts.map((s) => s?.trim()).filter(Boolean).join(" ");
  }
  if (step.state === "dialing") return step.prompt || "Please hold while we connect your call.";
  if (step.state === "voicemail") return step.prompt || "Please leave a message after the tone and we will call you back.";
  // after the conversation (the Greeting behind the "end" Passthru), when no transfer is waiting
  if (step.state === "ended") return goodbyeText(callLanguage((await loadRoutingConfig(ctx.store)).prompts, undefined));
  return "Please hold.";
}

/**
 * A Greeting in the natural voice (2026-12-04): Exotel's Greeting applet can only read text (in
 * Exotel's voice) or play a fixed file, so each Greeting in the flow is replaced by a Gather used
 * as a player: it plays this prompt as audio (one clip per sentence) and every exit continues to
 * what followed the Greeting. Waits 1 s for nothing and never repeats. Falls back to the text
 * (Exotel's voice) when a clip isn't ready.
 */
export async function say(ctx: EngineCtx, p: ExotelParams, opts: { voice?: (parts: string[]) => Promise<string | null> } = {}): Promise<GatherResponse> {
  const words = speakable(await prompt(ctx, p));
  const sentences = splitSentences(words);
  const voice = opts.voice ?? ((parts: string[]) => voiceUrl(parts));
  const url = await voice(sentences);
  const said = url ? { audio_url: url } : { text: words };
  return { gather_prompt: said, max_input_digits: 1, finish_on_key: "", input_timeout: 1, repeat_menu: 0, repeat_gather_prompt: said };
}
/** "A. B? C" -> ["A.", "B?", "C"]: one clip per sentence, so clips are shared between prompts. */
export const splitSentences = (s: string) => s.split(/(?<=[.!?।])\s+/).map((x) => x.trim()).filter(Boolean);

/** Said when the agent hangs up first and nobody else is put through (2026-11-30). */
export const goodbyeText = (lang: "hi" | "en") => lang === "hi"
  ? "सिंगल की एडवाइज़री को कॉल करने के लिए धन्यवाद।"
  : "Thank you for calling Single Key Advisory. Goodbye.";

export interface ConnectResponse {
  fetch_after_attempt: boolean;
  destination: { numbers: string[] };
  record: boolean;
  recording_channels: "single" | "dual";
  max_ringing_duration: number;
  max_conversation_duration: number;
  parallel_ringing?: { activate: boolean; max_parallel_attempts: number };
  /** What the caller hears while the phone rings / while on hold (Exotel dynamic Connect, v1.0). */
  music_on_hold: { type: "default_tone" | "operator_tone" } | { type: "custom_tone"; value: string };
  /** Spoken when the person rung answers; "both" = the caller hears it too (2026-12-01). */
  start_call_playback?: { playback_to: "both" | "callee"; type: "text" | "audio_url"; value: string };
}

/**
 * Settings -> Hold music, as Exotel's Connect `music_on_hold`. "telecrm" = our own tone at
 * APP_BASE_URL/api/exotel/hold-tone.wav. Anything that cannot work (no https APP_BASE_URL, a
 * broken custom link) falls back to Exotel's music rather than risk the call.
 */
export function musicOnHold(h: Pick<HoldQueue, "music" | "music_url">, base: string | undefined = process.env.APP_BASE_URL): ConnectResponse["music_on_hold"] {
  if (h.music === "ringtone") return { type: "operator_tone" };
  if (h.music === "telecrm") {
    const url = holdToneUrl(base);
    return url ? { type: "custom_tone", value: url } : { type: "default_tone" };
  }
  if (h.music === "custom" && /^https:\/\/\S+\.(wav|mp3)(\?\S*)?$/i.test(h.music_url?.trim() ?? "")) return { type: "custom_tone", value: h.music_url.trim() };
  return { type: "default_tone" };
}

/**
 * Tell the caller who the call goes to after a missed ring, BEFORE the next phone rings
 * (2026-12-01). Needs the extra boxes in Exotel's "if nobody answers" branches (Greeting ->
 * Passthru redial -> Connect, docs/exotel-integration.md §2), so it is off until
 * EXOTEL_ANNOUNCE_REDIRECT=on. Without it the message plays when the next person answers.
 */
export const announceRedirects = () => process.env.EXOTEL_ANNOUNCE_REDIRECT?.trim().toLowerCase() === "on";

/** The members rung in this attempt (target first; more than one only with parallel ringing). */
async function currentGroup(ctx: EngineCtx, callId: string): Promise<TeamMember[]> {
  const cfg = await loadRoutingConfig(ctx.store);
  return (await Engine.ringGroup(ctx, callId, cfg.parallel_ring_max)).filter((m) => m.phone);
}

/**
 * Connect applet (dynamic URL). First fetch: the target agent's mobile. With
 * fetch_after_attempt=true Exotel fetches again after a failed ring (DialCallStatus =
 * busy / no-answer / failed / canceled): the engine falls back to the CRM desk and we return
 * that number. When the engine ends in voicemail we return the SAME number again - Exotel
 * stops when two fetches return identical numbers and takes the "nobody answered" path - or
 * an empty list on the first fetch ("we didn't dial anyone"). Wire both paths to voicemail.
 */
export async function connect(ctx: EngineCtx, p: ExotelParams): Promise<ConnectResponse> {
  const call = await ensureCall(ctx, p);
  let failure = p.DialCallStatus ? DIAL_FAILURES[p.DialCallStatus] : undefined;
  if (Engine.isClientFirstLeg(call)) return connectLeg(ctx, call, p, failure);
  let session = await sessionOf(ctx, call.id);
  // a failed ring counts only when it is one of the numbers we asked for (2026-12-04): a new
  // Connect's first fetch repeats the previous Connect's result, which is not about this ring
  const pending = session?.context.dialPending;
  const whom = normalizePhone(p.DialWhomNumber);
  const ours = !!pending?.length && (!whom || pending.includes(whom));
  if (failure && session?.state === "dialing" && !ours) failure = undefined;
  if (failure && session?.state === "dialing") {
    const rung = (await currentGroup(ctx, call.id)).map((m) => m.id); // everyone rung last time failed
    const announcedBefore = !!session.context.announced;
    await transition(ctx, call.id, () => Engine.handleDialResult(ctx, call.id, failure, { rung }));
    session = await sessionOf(ctx, call.id);
    // first missed ring, moved on to someone else: stop this Connect (the same number again), so
    // Exotel takes "nobody answers": the Greeting says who the call goes to, then Passthru
    // redial -> the next Connect rings them
    const last = normalizePhone(p.DialWhomNumber);
    if (announceRedirects() && !announcedBefore && session?.state === "dialing" && last) {
      await transition(ctx, call.id, () => Engine.markRedirectAnnounced(ctx, call.id));
      await transition(ctx, call.id, () => Engine.noteDialPending(ctx, call.id, null)); // this Connect stops; the next one starts fresh
      const cfg = await loadRoutingConfig(ctx.store);
      return { fetch_after_attempt: true, destination: { numbers: [last] }, record: true, recording_channels: "dual",
        max_ringing_duration: 30, max_conversation_duration: 3600, music_on_hold: musicOnHold(cfg.hold_queue) };
    }
  }
  let numbers: string[] = [];
  let playback: ConnectResponse["start_call_playback"];
  if (session?.state === "dialing") {
    const group = await currentGroup(ctx, call.id);
    numbers = group.map((m) => m.phone!);
    // moved on after a missed ring: tell the caller who it goes to now (2026-12-01)
    if (failure && numbers.length) {
      const cfg = await loadRoutingConfig(ctx.store);
      const lang = callLanguage(cfg.prompts, session.context.language);
      const value = speakable(Engine.redirectAnnouncement(session.context.redirectedFrom, group.length === 1 ? group[0].full_name : null, lang));
      // in the natural voice when its clips are ready (2026-12-04: Exotel's voice here changed the voice mid-call)
      const audio = await voiceUrl(splitSentences(value), { budgetMs: 1500 });
      playback = audio ? { playback_to: "both", type: "audio_url", value: audio } : { playback_to: "both", type: "text", value };
    }
  } else if (session?.state === "connected") {
    const agent = session.target_agent_id ? await ctx.store.get<TeamMember>("team_members", session.target_agent_id) : null;
    if (agent?.phone) numbers = [agent.phone];
  } else if (failure && p.DialWhomNumber) {
    // only on a re-fetch after a failed ring: the same number again makes Exotel stop. On a
    // first fetch (e.g. the Connect after the conversation) DialWhomNumber is left over from the
    // earlier Connect and must not be dialled again
    const last = normalizePhone(p.DialWhomNumber);
    if (last) numbers = [last];
  }
  if (session?.state === "dialing") {
    const asked = numbers.map((n) => normalizePhone(n)).filter((n): n is string => !!n);
    await transition(ctx, call.id, () => Engine.noteDialPending(ctx, call.id, asked.length ? asked : null));
  }
  const cfg = await loadRoutingConfig(ctx.store);
  return {
    fetch_after_attempt: true,
    destination: { numbers },
    record: true, recording_channels: "dual",
    max_ringing_duration: 30, max_conversation_duration: 3600,
    music_on_hold: musicOnHold(cfg.hold_queue),
    ...(numbers.length > 1 && { parallel_ringing: { activate: true, max_parallel_attempts: numbers.length } }),
    ...(playback && { start_call_playback: playback }),
  };
}

/**
 * Connect for a client-first transfer: the colleague's mobile, once. A failed ring settles the
 * transfer (and leaves a reminder); the same number is returned so Exotel stops and takes the
 * "nobody answers" branch, where the client hears the sorry message.
 */
async function connectLeg(ctx: EngineCtx, call: Call, p: ExotelParams, failure: DialResult | undefined): Promise<ConnectResponse> {
  const colleague = await legColleague(ctx, call);
  let numbers: string[] = [];
  if (failure) {
    await Engine.clientFirstFailed(ctx, call.id, failure);
    const last = normalizePhone(p.DialWhomNumber) ?? colleague?.phone ?? null;
    if (last) numbers = [last];
  } else if (call.status === "connecting" && colleague?.phone) {
    numbers = [colleague.phone];
  }
  const cfg = await loadRoutingConfig(ctx.store);
  return {
    fetch_after_attempt: true,
    destination: { numbers },
    record: true, recording_channels: "dual",
    max_ringing_duration: 30, max_conversation_duration: 3600,
    music_on_hold: musicOnHold(cfg.hold_queue),
  };
}

/**
 * Passthru after the conversation ends ("After the call conversation ends" transition).
 * The answered agent becomes the sticky agent through the normal engine path.
 */
export async function end(ctx: EngineCtx, p: ExotelParams): Promise<{ select: Select; step?: RouteStep }> {
  const call = await findCall(ctx, requireSid(p));
  if (!call) throw new AppError(404, "not_found", "Call not found");
  if (Engine.isClientFirstLeg(call)) {
    // the colleague talked to the client: answered (settles the transfer), then closed
    if (p.DialCallStatus === "completed" && call.status === "connecting") {
      const answeredAt = new Date(Math.max(new Date(call.started_at).getTime(), ctx.now.getTime() - talkSeconds(p) * 1000));
      await Engine.completeOutbound({ ...ctx, now: answeredAt }, call.id, "answered");
    } else if (call.status === "connecting") {
      await Engine.clientFirstFailed(ctx, call.id, DIAL_FAILURES[p.DialCallStatus ?? ""] ?? "no_answer");
    }
    await Engine.endOutbound(ctx, call.id);
    await saveRecording(ctx, call.id, p.RecordingUrl, "call");
    return { select: "ended" };
  }
  const session = await sessionOf(ctx, call.id);
  if (session?.state === "dialing" && p.DialCallStatus === "completed") {
    const talk = talkSeconds(p);
    const answeredAt = new Date(Math.max(new Date(call.started_at).getTime(), ctx.now.getTime() - talk * 1000));
    // with parallel ringing, DialWhomNumber tells who actually picked up
    const whom = normalizePhone(p.DialWhomNumber);
    const answeredBy = whom ? (await currentGroup(ctx, call.id)).find((m) => m.phone === whom)?.id ?? null : null;
    await transition(ctx, call.id, () => Engine.handleDialResult({ ...ctx, now: answeredAt }, call.id, "answered", { answeredBy }));
    await keepCallbackTransfer(ctx, call.id);
  }
  // same-call transfer (2026-11-30): the agent hung up after clicking Transfer, the caller is
  // still on the line. Ring the colleague; the flow's Greeting + Connect after this step do it.
  const handover = await Engine.startHandover(ctx, call.id);
  if (handover) {
    await saveRecording(ctx, call.id, p.RecordingUrl, "call");
    return { select: selectFor(handover), step: handover };
  }
  const step = await transition(ctx, call.id, () => Engine.hangup(ctx, call.id));
  await saveRecording(ctx, call.id, p.RecordingUrl, "call");
  return { select: "ended", step };
}

/**
 * A "Call back from colleague" transfer can reach the client while the original call is still
 * open (Exotel only reports the call at its end). The end then reports the first agent as the
 * one who answered; put the call back with the colleague, which is what seeds their sticky agent.
 */
async function keepCallbackTransfer(ctx: EngineCtx, callId: string) {
  const [moved] = await ctx.store.list<CallTransfer>("call_transfers", { eq: { call_id: callId, status: "answered" }, order: { column: "created_at", ascending: false }, limit: 1 });
  if (!moved?.callback_call_id) return;
  await ctx.store.update<Call>("calls", callId, { answered_agent_id: moved.to_member_id, routed_agent_id: moved.to_member_id, ...(moved.department_id && { department_id: moved.department_id }) });
}

/** Passthru after the Voicemail applet: callback reminder + the recording link. */
/**
 * Passthru after the Greeting in a "nobody answers" branch (2026-12-01): when the call was moved
 * on to someone else (the Greeting just said so), answer 200 and the flow goes to the next
 * Connect. Otherwise do what the voicemail step does and answer "not dialing" (409), so the
 * Passthru's other exit hangs up.
 */
export async function redial(ctx: EngineCtx, p: ExotelParams): Promise<{ dial: boolean; step?: RouteStep }> {
  const call = await findCall(ctx, requireSid(p));
  if (call && !Engine.isClientFirstLeg(call) && (await sessionOf(ctx, call.id))?.state === "dialing") return { dial: true };
  return { dial: false, ...(await voicemail(ctx, p)) };
}

export async function voicemail(ctx: EngineCtx, p: ExotelParams): Promise<{ select: Select; step?: RouteStep }> {
  const call = await findCall(ctx, requireSid(p));
  if (!call) throw new AppError(404, "not_found", "Call not found");
  if (Engine.isClientFirstLeg(call)) {
    // the client heard the sorry message; the reminder was left when the ring failed
    if (call.status === "connecting") await Engine.clientFirstFailed(ctx, call.id, "no_answer");
    await Engine.endOutbound(ctx, call.id);
    return { select: "ended" };
  }
  const session = await sessionOf(ctx, call.id);
  let step: RouteStep;
  if (session?.state === "voicemail") step = await transition(ctx, call.id, () => Engine.leaveVoicemail(ctx, call.id, null));
  else step = await transition(ctx, call.id, () => Engine.hangup(ctx, call.id));
  await saveRecording(ctx, call.id, p.RecordingUrl, "voicemail");
  return { select: "ended", step };
}

/** Store an Exotel recording link once per (call, url). Only https links are kept. */
export async function saveRecording(ctx: EngineCtx, callId: string, url: string | undefined, kind: "call" | "voicemail") {
  if (!url || !/^https:\/\//.test(url)) return;
  const existing = await ctx.store.list<{ provider_url: string }>("recordings", { eq: { call_id: callId } });
  if (existing.some((r) => r.provider_url === url)) return;
  try {
    await ctx.store.insert("recordings", { call_id: callId, provider_url: url.slice(0, 2000), kind });
  } catch (e) {
    if (!isConflict(e)) throw e; // a parallel callback stored it first
    return;
  }
  // copy it to Drive and transcribe it soon, without waiting for the next scheduled run
  void import("../jobs/background").then((m) => m.runSoon()).catch(() => {});
}

/* ---------------- outbound click-to-call status callback ---------------- */

/** StatusCallback body (JSON or form) for calls placed with Calls/connect. */
export interface ExotelStatus {
  CallSid?: string; Status?: string; EventType?: string; ConversationDuration?: string | number;
  RecordingUrl?: string; CustomField?: string; DateUpdated?: string;
}

const OUT_FAILURES: Record<string, DialResult> = { busy: "busy", "no-answer": "no_answer", failed: "failed", canceled: "no_answer" };

/**
 * `answered` event -> the client picked up (the agent leg is dialled first).
 * `terminal` event -> close the call; `completed` with talk time counts as answered.
 * Matched by CustomField (our call id, known before Exotel's Sid is saved) or by CallSid.
 */
export async function outboundStatus(ctx: EngineCtx, b: ExotelStatus): Promise<Call> {
  let call = b.CustomField ? await ctx.store.get<Call>("calls", b.CustomField).catch(() => null) : null;
  if (call && b.CallSid && call.provider_call_id && call.provider_call_id !== b.CallSid) call = null;
  if (!call && b.CallSid) call = await findCall(ctx, b.CallSid);
  if (!call || call.direction !== "outbound") throw new AppError(404, "not_found", "Outbound call not found");

  const status = (b.Status ?? "").toLowerCase();
  const event = (b.EventType ?? "terminal").toLowerCase();
  const talk = Math.max(0, Number(b.ConversationDuration) || 0);
  if (Engine.isClientFirstLeg(call)) {
    // the client picking up is not the transfer being answered: the flow's end step decides that.
    // At the end, a call the flow never marked answered is closed as not answered.
    if (event !== "answered") {
      if (call.status === "connecting") await Engine.completeOutbound(ctx, call.id, OUT_FAILURES[status] ?? "no_answer");
      call = await Engine.endOutbound(ctx, call.id);
      await saveRecording(ctx, call.id, b.RecordingUrl, "call");
    }
    return call;
  }
  if (event === "answered") {
    call = await Engine.completeOutbound(ctx, call.id, "answered");
  } else {
    if (status === "completed" && talk > 0) {
      const answeredAt = new Date(Math.max(new Date(call.started_at).getTime(), ctx.now.getTime() - talk * 1000));
      await Engine.completeOutbound({ ...ctx, now: answeredAt }, call.id, "answered");
    } else {
      await Engine.completeOutbound(ctx, call.id, OUT_FAILURES[status] ?? "no_answer");
    }
    call = await Engine.endOutbound(ctx, call.id);
  }
  await saveRecording(ctx, call.id, b.RecordingUrl, "call");
  return call;
}
