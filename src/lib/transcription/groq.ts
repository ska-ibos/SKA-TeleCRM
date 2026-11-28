/**
 * Call transcripts with Groq's Whisper API (free plan, 2026-11-27). See docs/call-transcripts.md.
 *
 *   GROQ_API_KEY          from console.groq.com (free, no card). Server-only.
 *   GEMINI_API_KEY        or this one, from aistudio.google.com/apikey (free tier), when Groq
 *                         sign-up is blocked (2026-11-28). See ./gemini.ts.
 *   TRANSCRIPT_PROVIDER   optional "groq" | "gemini"; by default whichever key is set (Groq first)
 *   GEMINI_MODEL          optional; default gemini-3.5-flash, falling back to newer ones (./gemini.ts)
 *   TRANSCRIPT_LANGUAGE   "both" (default): as spoken + English translation
 *                         "original": as spoken only · "english": English translation only
 *
 * Groq's free plan accepts files up to 25 MB (a dual-channel MP3 of ~25 minutes) and about
 * 2 hours of audio per hour. The key is only ever sent to api.groq.com and never logged.
 */

import { DEFAULT_GEMINI_MODEL, transcribeWithGemini } from "./gemini";

export type TranscriptMode = "original" | "english" | "both";
export type TranscriptProvider = "groq" | "gemini";
export interface TranscriptConfig { provider: TranscriptProvider; apiKey: string; mode: TranscriptMode; model: string }
export interface TranscriptResult { text: string | null; textEn: string | null; language: string | null }

const API = "https://api.groq.com/openai/v1/audio";
/** Groq free plan upload limit. */
export const MAX_TRANSCRIBE_BYTES = 25 * 1024 * 1024;
const MODES: TranscriptMode[] = ["original", "english", "both"];
/** Words Whisper should spell the way the office does. */
const VOCABULARY = "Single Key Advisory. GST, TDS, ROC, MIS, FA 360, Income Tax, Internal Audit, CRM desk, ITR, PAN, GSTIN.";

const KEY_RE = /^[A-Za-z0-9_-]{20,200}$/;
const MODEL_RE = /^gemini-[a-z0-9.-]{1,60}$/;
const PROVIDERS: TranscriptProvider[] = ["groq", "gemini"];
const KEY_VAR: Record<TranscriptProvider, string> = { groq: "GROQ_API_KEY", gemini: "GEMINI_API_KEY" };

type Env = Record<string, string | undefined>;
/** The chosen provider: TRANSCRIPT_PROVIDER, else whichever key is set (Groq first). */
function pickProvider(env: Env): TranscriptProvider | "invalid" | null {
  const want = env.TRANSCRIPT_PROVIDER?.trim().toLowerCase();
  if (want) return PROVIDERS.includes(want as TranscriptProvider) ? (want as TranscriptProvider) : "invalid";
  if (env.GROQ_API_KEY?.trim()) return "groq";
  if (env.GEMINI_API_KEY?.trim()) return "gemini";
  return null;
}

/** "not configured", what is wrong (names the variable, never its value), or null when ready. */
export function transcriptProblem(env: Env = process.env): string | null {
  const provider = pickProvider(env);
  if (provider === "invalid") return `TRANSCRIPT_PROVIDER must be one of: ${PROVIDERS.join(", ")}`;
  if (!provider) return "not configured";
  const name = KEY_VAR[provider];
  const key = env[name]?.trim();
  if (!key) return `TRANSCRIPT_PROVIDER is ${provider} but ${name} is not set`;
  if (!KEY_RE.test(key)) return `${name} does not look like a ${providerLabel(provider)} API key (check for spaces or quotes)`;
  const mode = env.TRANSCRIPT_LANGUAGE?.trim().toLowerCase();
  if (mode && !MODES.includes(mode as TranscriptMode)) return `TRANSCRIPT_LANGUAGE must be one of: ${MODES.join(", ")}`;
  const model = env.GEMINI_MODEL?.trim();
  if (provider === "gemini" && model && !MODEL_RE.test(model)) return "GEMINI_MODEL must look like gemini-3.5-flash";
  return null;
}

/** The settings, or null when transcripts are off (no key) or misconfigured (see transcriptProblem). */
export function transcriptConfig(env: Env = process.env): TranscriptConfig | null {
  if (transcriptProblem(env) !== null) return null;
  const provider = pickProvider(env) as TranscriptProvider;
  const apiKey = env[KEY_VAR[provider]]!.trim();
  const mode = (env.TRANSCRIPT_LANGUAGE?.trim().toLowerCase() || "both") as TranscriptMode;
  const model = provider === "groq" ? "whisper-large-v3" : env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return { provider, apiKey, mode, model };
}
/** "Groq" / "Gemini" for screens and the Drive .txt. */
export function providerLabel(p: TranscriptProvider) { return p === "groq" ? "Groq" : "Gemini"; }
export const transcriptsEnabled = () => transcriptConfig() !== null;

interface Segment { start?: number; text?: string }
interface WhisperJson { text?: string; language?: string; segments?: Segment[] }

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/** "[00:12] text" per segment, so a reader can jump to that point in the recording. */
export function formatSegments(j: WhisperJson): string | null {
  const lines = (j.segments ?? [])
    .map((s) => ({ at: Number(s.start ?? 0), text: (s.text ?? "").trim() }))
    .filter((s) => s.text)
    .map((s) => `[${clock(s.at)}] ${s.text}`);
  const out = lines.length ? lines.join("\n") : (j.text ?? "").trim();
  return out ? out.slice(0, 200_000) : null;
}

const isEnglish = (lang: string | null) => !!lang && /^(en|english)$/i.test(lang.trim());

/** Turn Groq's HTTP errors into messages an admin can act on (no key, no response body echo). */
function groqError(status: number, what: string): Error {
  if (status === 401 || status === 403) return new Error("Groq rejected GROQ_API_KEY. Create a new key at console.groq.com and update .env");
  if (status === 413) return new Error("The recording is larger than Groq's 25 MB limit");
  if (status === 429) return new Error("Groq's free-plan limit was reached. It is tried again later");
  if (status >= 500) return new Error(`Groq had a server error (HTTP ${status}). It is tried again later`);
  return new Error(`Groq could not ${what} the recording (HTTP ${status})`);
}

async function whisper(kind: "transcriptions" | "translations", audio: Buffer, type: string, fileName: string, cfg: TranscriptConfig, fetchImpl: typeof fetch): Promise<WhisperJson> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type }), fileName);
  form.append("model", cfg.model);
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  form.append("prompt", VOCABULARY);
  const res = await fetchImpl(`${API}/${kind}`, {
    method: "POST", headers: { authorization: `Bearer ${cfg.apiKey}` }, body: form, signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw groqError(res.status, kind === "translations" ? "translate" : "transcribe");
  return (await res.json()) as WhisperJson;
}

/**
 * Transcribe one recording. "both": as spoken, plus an English translation unless the call was
 * already in English. "english": the translation only. "original": as spoken only.
 */
export async function transcribe(audio: Buffer, type: string, fileName: string, cfg: TranscriptConfig, fetchImpl: typeof fetch = fetch): Promise<TranscriptResult> {
  if (cfg.provider === "gemini") return transcribeWithGemini(audio, type, cfg, fetchImpl);
  if (!audio.length) throw new Error("The recording file is empty");
  if (audio.length > MAX_TRANSCRIBE_BYTES) throw new Error("The recording is larger than Groq's 25 MB limit (about 25 minutes)");
  if (cfg.mode === "english") {
    const en = await whisper("translations", audio, type, fileName, cfg, fetchImpl);
    return { text: null, textEn: formatSegments(en), language: en.language?.slice(0, 40) ?? null };
  }
  const j = await whisper("transcriptions", audio, type, fileName, cfg, fetchImpl);
  const language = j.language?.slice(0, 40) ?? null;
  const text = formatSegments(j);
  if (cfg.mode === "original" || !text || isEnglish(language)) return { text, textEn: null, language };
  const en = await whisper("translations", audio, type, fileName, cfg, fetchImpl);
  return { text, textEn: formatSegments(en), language };
}
