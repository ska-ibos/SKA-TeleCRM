import { createHash } from "node:crypto";
import { joinWav } from "./wav";
import { synthesize, ttsConfig } from "./gemini-tts";
import { edgeVoice, synthesizeEdge } from "./edge-tts";

/**
 * Which voice makes the clips (2026-12-04): VOICE_PROVIDER = "edge" (default: free Microsoft
 * Edge neural voice, see edge-tts.ts) or "gemini" (needs GEMINI_API_KEY with billing).
 */
export type VoiceProvider = "edge" | "gemini";
export const voiceProvider = (env: Record<string, string | undefined> = process.env): VoiceProvider =>
  env.VOICE_PROVIDER?.trim().toLowerCase() === "gemini" ? "gemini" : "edge";
/** The clip's voice, part of its key: changing the voice makes new clips. */
export function voiceId(env: Record<string, string | undefined> = process.env, text = ""): string {
  return voiceProvider(env) === "gemini" ? `gemini:${ttsConfig(env)?.voice ?? ""}` : `edge:${edgeVoice(env, text)}`;
}
/** Speak with the configured provider. */
export const speakWith = (env: Record<string, string | undefined> = process.env) =>
  (t: string) => (voiceProvider(env) === "gemini" ? synthesize(t, { env }) : synthesizeEdge(t, { env }));

/**
 * Natural voice for the IVR (2026-12-02). Every sentence TeleCRM gives Exotel to speak is turned
 * into a WAV clip once (Gemini text-to-speech) and kept in Supabase Storage (bucket "tc-voice").
 * The Gather step then answers `gather_prompt: { audio_url }` with the clips of that prompt joined
 * (`/api/exotel/voice/<k1>-<k2>….wav`). A prompt whose clips are not ready, or any failure, falls
 * back to the text Exotel reads itself, so a call never waits or breaks.
 *
 *   EXOTEL_NATURAL_VOICE  "on" = use it on calls; "warm" = only prepare clips; anything else = off
 *   APP_BASE_URL          https address Exotel fetches the audio from (already set for hold music)
 */
export type VoiceMode = "off" | "warm" | "on";
export function voiceMode(env: Record<string, string | undefined> = process.env): VoiceMode {
  const m = env.EXOTEL_NATURAL_VOICE?.trim().toLowerCase();
  if ((m !== "on" && m !== "warm") || !baseUrl(env)) return "off";
  if (voiceProvider(env) === "gemini" && !env.GEMINI_API_KEY?.trim()) return "off";
  return m;
}
const baseUrl = (env: Record<string, string | undefined> = process.env) => {
  const b = env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  return b && /^https:\/\/[^\s/]+/.test(b) ? b : null;
};

/**
 * Where clips live. `directUrl`: a signed link Exotel can fetch a stored file with, straight from
 * the Supabase Storage CDN (the bucket stays private).
 */
export interface ClipStore { get(key: string): Promise<Buffer | null>; has(key: string): Promise<boolean>; put(key: string, wav: Buffer): Promise<void>; directUrl?(name: string): Promise<string | null> }

export function memoryClips(): ClipStore & { map: Map<string, Buffer> } {
  const map = new Map<string, Buffer>();
  return { map, get: async (k) => map.get(k) ?? null, has: async (k) => map.has(k), put: async (k, w) => { map.set(k, w); } };
}

/**
 * Which clips exist, from one listing of the bucket at most every `everyMs` (2026-12-04: a request
 * per clip added load to the shared database). Lookups arriving while a listing runs wait for that
 * same listing: before, the second of two simultaneous calls saw an empty list, thought its clips
 * were missing and fell back to Exotel's voice. A failed listing is tried again by the next lookup.
 */
export function clipIndex(listPage: (offset: number) => Promise<string[]>, everyMs = 60_000) {
  const known = new Set<string>();
  let listedAt = 0;
  let listing: Promise<void> | null = null;
  return {
    add: (k: string) => { known.add(k); },
    async has(k: string): Promise<boolean> {
      if (known.has(k)) return true;
      if (!listing || Date.now() - listedAt > everyMs) {
        listedAt = Date.now();
        listing = (async () => {
          for (let offset = 0; offset < 5000; offset += 1000) {
            const names = await listPage(offset);
            for (const n of names) known.add(n.replace(/\.wav$/, ""));
            if (names.length < 1000) break;
          }
        })().catch(() => { listedAt = 0; });
      }
      await listing;
      return known.has(k);
    },
  };
}

const BUCKET = "tc-voice";
let sbClips: ClipStore | null = null;
const signed = new Map<string, { url: string; until: number }>();
/** Recently used clips in memory (2026-12-04), at most ~40 MB, so a slow database doesn't delay the audio. */
const memo = new Map<string, Buffer>();
let memoBytes = 0;
function remember(k: string, wav: Buffer) {
  if (memo.has(k)) return;
  memo.set(k, wav);
  memoBytes += wav.length;
  for (const [old, b] of memo) {
    if (memoBytes <= 40 * 1024 * 1024) break;
    memo.delete(old);
    memoBytes -= b.length;
  }
}
/** Supabase Storage clips (service role; the bucket is private, Exotel gets them through our route). */
export async function storageClips(): Promise<ClipStore> {
  if (sbClips) return sbClips;
  const { createAdminClient } = await import("../supabase/server");
  const sb = createAdminClient().storage.from(BUCKET);
  const index = clipIndex(async (offset) => {
    const { data, error } = await sb.list("", { limit: 1000, offset });
    if (error) throw new Error(error.message);
    return (data ?? []).map((f) => f.name);
  });
  sbClips = {
    // signed link (2026-12-04): Exotel fetches the ready-made prompt file straight from the
    // Supabase Storage CDN, with no TeleCRM function (cold start, slow database) in between.
    // The bucket stays private; links last 7 days and are reused for 6 (one request per file).
    async directUrl(name) {
      const hit = signed.get(name);
      if (hit && hit.until > Date.now()) return hit.url;
      const { data, error } = await sb.createSignedUrl(`${name}.wav`, 7 * 86_400);
      if (error || !data?.signedUrl) return null;
      if (signed.size > 2000) signed.clear();
      signed.set(name, { url: data.signedUrl, until: Date.now() + 6 * 86_400_000 });
      return data.signedUrl;
    },
    async get(k) {
      const hit = memo.get(k);
      if (hit) return hit;
      const { data, error } = await sb.download(`${k}.wav`);
      if (error || !data) return null;
      index.add(k);
      const wav = Buffer.from(await data.arrayBuffer());
      remember(k, wav);
      return wav;
    },
    has: (k) => index.has(k),
    async put(k, w) {
      const { error } = await sb.upload(`${k}.wav`, w, { contentType: "audio/wav", upsert: true });
      if (error) throw new Error(`Saving the voice clip failed: ${error.message}`);
      index.add(k);
      remember(k, w);
    },
  };
  return sbClips;
}

/** Same text + voice -> same clip. v2 (2026-12-02): clips without the spoken style instruction. 20 hex characters (80 bits): unguessable, short enough for a URL. */
export function clipKey(text: string, env: Record<string, string | undefined> = process.env): string {
  // v2 keys kept for Gemini clips already made; Edge clips get their own (v3)
  const voice = voiceProvider(env) === "gemini" ? ttsConfig(env)?.voice ?? "" : voiceId(env, text);
  return createHash("sha256").update(`${voiceProvider(env) === "gemini" ? "v2" : "v3"}|${voice}|${text.replace(/\s+/g, " ").trim()}`).digest("hex").slice(0, 20);
}
export const CLIP_FILE = /^([a-f0-9]{20})(-[a-f0-9]{20}){0,23}\.wav$/;

/**
 * Join and store the files of whole prompts (2026-12-04), e.g. "re-prompt + menu", so the first
 * call that needs one already gets a ready-made file. Only prompts whose sentences all have clips.
 */
export async function prejoin(clips: ClipStore, prompts: string[][], opts: { limit?: number; env?: Record<string, string | undefined> } = {}) {
  let joined = 0;
  for (const parts of prompts) {
    if (joined >= (opts.limit ?? 20)) break;
    const keys = parts.map((p) => p.trim()).filter(Boolean).map((t) => clipKey(t, opts.env));
    if (keys.length < 2) continue;
    const name = keys.join("-");
    if (await clips.has(name)) continue;
    const bufs = await Promise.all(keys.map((k) => clips.get(k)));
    if (bufs.some((b) => !b)) continue;
    await clips.put(name, joinWav(bufs as Buffer[]));
    joined++;
  }
  return joined;
}

/** Make the clips that are missing (at most `limit`), one at a time. */
export async function makeClips(clips: ClipStore, texts: string[], opts: { limit?: number; speak?: (t: string) => Promise<Buffer>; env?: Record<string, string | undefined> } = {}) {
  const speak = opts.speak ?? speakWith(opts.env);
  let made = 0;
  const errors: string[] = [];
  for (const t of [...new Set(texts.map((x) => x.trim()).filter(Boolean))]) {
    if (made >= (opts.limit ?? 50)) break;
    const k = clipKey(t, opts.env);
    if (await clips.has(k)) continue;
    try { await clips.put(k, await speak(t)); made++; } catch (e) { errors.push((e as Error).message); if (/quota|rejected/.test((e as Error).message)) break; }
  }
  return { made, ...(errors.length ? { errors: errors.slice(0, 3) } : {}) };
}

/**
 * Keep making clips after the response was sent (2026-12-04). On Vercel a function stops when
 * it has answered, so a clip still being made when Exotel got its answer was lost and the same
 * caller fell back to Exotel's voice every time. Next's after() keeps it running; outside a
 * request (tests, jobs) the promise simply continues.
 */
export function finishLater(work: Promise<unknown>) {
  const done = work.catch(() => undefined);
  void import("next/server").then(({ after }) => { try { after(() => done); } catch { /* not in a request */ } }).catch(() => undefined);
}

/** True when every sentence already has a clip (no making). */
export async function clipsReady(parts: string[], opts: { clips?: ClipStore; env?: Record<string, string | undefined> } = {}): Promise<boolean> {
  const env = opts.env ?? process.env;
  if (voiceMode(env) !== "on") return false;
  try {
    const clips = opts.clips ?? await storageClips();
    return (await Promise.all(parts.map((t) => t.trim()).filter(Boolean).map((t) => clips.has(clipKey(t, env))))).every(Boolean);
  } catch { return false; }
}

/** Make these clips in the background (for the next call). */
export async function prepareLater(texts: string[], opts: { clips?: ClipStore; env?: Record<string, string | undefined>; speak?: (t: string) => Promise<Buffer> } = {}) {
  const env = opts.env ?? process.env;
  if (voiceMode(env) === "off") return;
  try {
    const clips = opts.clips ?? await storageClips();
    finishLater(makeClips(clips, texts, { env, speak: opts.speak }));
  } catch { /* no storage: nothing to do */ }
}

/**
 * The audio address for a prompt made of `parts` (spoken one after another), or null when the
 * natural voice is off or a clip is not ready. Missing clips are made right away within
 * `budgetMs` (Exotel waits at most 5 s for the Gather answer); if that takes longer, this call
 * uses the text and the clips are ready for the next one.
 */
export async function voiceUrl(parts: string[], opts: { clips?: ClipStore; budgetMs?: number; speak?: (t: string) => Promise<Buffer>; env?: Record<string, string | undefined> } = {}): Promise<string | null> {
  const env = opts.env ?? process.env;
  if (voiceMode(env) !== "on") return null;
  const texts = parts.map((p) => p.trim()).filter(Boolean);
  if (!texts.length || texts.length > 24) return null;
  try {
    const clips = opts.clips ?? await storageClips();
    const keys = texts.map((t) => clipKey(t, env));
    // "missing" is double-checked by fetching the clip itself (2026-12-04): a failed listing must
    // not send a caller to Exotel's voice when the clip is actually there
    const present = async (k: string) => (await clips.has(k)) || !!(await withTimeout(clips.get(k), 1000).catch(() => null));
    const missing = (await Promise.all(keys.map(async (k, i) => ((await present(k)) ? null : texts[i])))).filter((t): t is string => !!t);
    if (missing.length) {
      const work = makeClips(clips, missing, { speak: opts.speak, env });
      finishLater(work); // finished even after Exotel got its answer
      const done = await Promise.race([work.then((r) => r.made === missing.length), new Promise<false>((res) => setTimeout(() => res(false), opts.budgetMs ?? 2500))]);
      if (!done) return null; // keeps going in the background; the next call gets the clips
    }
    const name = keys.join("-");
    const viaRoute = `${baseUrl(env)}/api/exotel/voice/${name}.wav`;
    if (!clips.directUrl) return viaRoute;
    // a signed link to the stored file, or (slow storage) the route that serves it itself
    const link = () => withTimeout(clips.directUrl!(name), 1200).then((u) => u ?? viaRoute, () => viaRoute);
    // one sentence: its clip is the file. Several: the joined file, made once and stored (2026-12-04)
    if (keys.length === 1 || await clips.has(name)) return link();
    const join = (async () => {
      const bufs = await Promise.all(keys.map((k) => clips.get(k)));
      if (bufs.some((b) => !b)) throw new Error("a clip is missing");
      await clips.put(name, joinWav(bufs as Buffer[]));
    })();
    finishLater(join);
    const joined = await Promise.race([join.then(() => true, () => false), new Promise<false>((res) => setTimeout(() => res(false), 1500))]);
    return joined ? link() : viaRoute; // the route joins on the fly meanwhile
  } catch (e) {
    console.warn("[voice] falling back to Exotel's voice:", (e as Error).message);
    return null;
  }
}
const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/**
 * The voice address of a prompt without any lookup (2026-12-05): for emergency answers when the
 * database is too slow. Served by our route, which Vercel's CDN keeps, so it needs no database once
 * fetched. Null when the natural voice is off.
 */
export function cachedVoiceUrl(parts: string[], env: Record<string, string | undefined> = process.env): string | null {
  if (voiceMode(env) !== "on") return null;
  const keys = parts.map((p) => p.trim()).filter(Boolean).map((t) => clipKey(t, env));
  return keys.length ? `${baseUrl(env)}/api/exotel/voice/${keys.join("-")}.wav` : null;
}

/** The WAV for a /api/exotel/voice/<keys>.wav request, or null when a clip is missing. */
export async function voiceFile(file: string, clips?: ClipStore): Promise<Buffer | null> {
  if (!CLIP_FILE.test(file)) return null;
  const store = clips ?? await storageClips();
  const bufs = await Promise.all(file.replace(/\.wav$/, "").split("-").map((k) => store.get(k)));
  if (bufs.some((b) => !b)) return null;
  return joinWav(bufs as Buffer[]);
}
