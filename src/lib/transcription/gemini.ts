/**
 * Call transcripts with Google Gemini (free tier of Google AI Studio, 2026-11-28).
 * The alternative to Groq when a Groq account can't be made. See docs/call-transcripts.md.
 *
 * One request returns the transcript as spoken and, per line, the English translation, as JSON.
 * The audio is sent inline, and Google caps a request at 20 MB, so recordings up to 14 MB
 * (base64 adds a third) are accepted. The key is only ever sent to generativelanguage.googleapis.com
 * in a header, and never logged or echoed in errors.
 */
import type { TranscriptConfig, TranscriptResult } from "./groq";

const API = "https://generativelanguage.googleapis.com/v1beta/models";
/**
 * Google retires models for new keys (gemini-2.5-flash returned 404 "no longer available to new
 * users" on 2026-11-28) and busy models return 503. Without GEMINI_MODEL these are tried in order;
 * a 404, 503 or 429 (each model has its own free-tier quota, 2026-12-01) moves on to the next one. Checked against a real key on 2026-11-28.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";
export const GEMINI_FALLBACKS = [DEFAULT_GEMINI_MODEL, "gemini-3.8-flash", "gemini-flash-latest"];
/** Largest recording sent inline (Google's 20 MB request cap, minus base64 overhead). */
export const MAX_GEMINI_BYTES = 14 * 1024 * 1024;
const VOCABULARY = "Single Key Advisory, GST, TDS, ROC, MIS, FA 360, Income Tax, Internal Audit, CRM desk, ITR, PAN, GSTIN";

/** Gemini's audio types; Exotel sends MP3 as audio/mpeg. */
function geminiMime(type: string): string {
  const t = type.toLowerCase().split(";")[0].trim();
  if (t === "audio/mpeg" || t === "audio/mpeg3" || t === "audio/x-mpeg-3" || t === "audio/mp3") return "audio/mp3";
  if (t === "audio/x-wav" || t === "audio/wave" || t === "audio/wav") return "audio/wav";
  if (["audio/ogg", "audio/aac", "audio/flac", "audio/aiff"].includes(t)) return t;
  return "audio/mp3";
}

interface GeminiLine { start?: string | number; text?: string; english?: string }
interface GeminiTranscript { language?: string; lines?: GeminiLine[] }

/** "12", "0:12", "01:02:03" -> seconds; anything else -> 0. */
export function seconds(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, v);
  const parts = String(v ?? "").trim().split(":").map((p) => Number(p));
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
const clock = (s: number) => {
  const t = Math.floor(s);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/** "[mm:ss] text" lines from one field of Gemini's answer, or null when there is no text. */
export function geminiLines(lines: GeminiLine[], field: "text" | "english"): string | null {
  const out = lines
    .map((l) => ({ at: seconds(l.start), text: String(l[field] ?? "").replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text)
    .map((l) => `[${clock(l.at)}] ${l.text}`)
    .join("\n");
  return out ? out.slice(0, 200_000) : null;
}

function geminiError(status: number, body: string, model: string): Error {
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(body))
    return new Error("Google rejected GEMINI_API_KEY. Create a new key at aistudio.google.com/apikey and update .env");
  if (status === 413) return new Error("The recording is larger than Gemini's 20 MB request limit");
  if (status === 429) return new Error("Gemini's free-tier limit was reached. It is tried again later");
  if (status === 503) return new Error("Gemini is busy right now (HTTP 503). It is tried again later");
  if (status >= 500) return new Error(`Gemini had a server error (HTTP ${status}). It is tried again later`);
  if (status === 404) return new Error(`Google no longer offers the Gemini model "${model}" to this key. Set GEMINI_MODEL in .env to a current one (e.g. ${DEFAULT_GEMINI_MODEL}), or remove it to use the default`);
  return new Error(`Gemini could not transcribe the recording (HTTP ${status})`);
}

function instructions(mode: TranscriptConfig["mode"]): string {
  const what = mode === "original"
    ? `"text": exactly what was said, in the language and script it was spoken (Hindi in Devanagari, Hinglish in Latin letters, English as English). Leave "english" empty.`
    : mode === "english"
      ? `"english": an English translation of what was said. Leave "text" empty.`
      : `"text": exactly what was said, in the language and script it was spoken (Hindi in Devanagari, Hinglish in Latin letters, English as English); "english": the English translation of that line (repeat it when the line is already English).`;
  return [
    "This is a phone call recording from an Indian accounting and tax advisory firm.",
    "Transcribe the whole call, start to end, without summarising or skipping anything.",
    "Split it into short lines of one or two sentences. For each line give \"start\" (time in the recording as mm:ss) and",
    what,
    `Spell these the way the firm does: ${VOCABULARY}. Write numbers as digits.`,
    "Set \"language\" to the main language spoken, as a lower-case English word (english, hindi, gujarati, marathi...).",
    "If there is no speech, return an empty list.",
  ].join(" ");
}

const SCHEMA = {
  type: "OBJECT",
  properties: {
    language: { type: "STRING" },
    lines: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { start: { type: "STRING" }, text: { type: "STRING" }, english: { type: "STRING" } }, required: ["start"] },
    },
  },
  required: ["language", "lines"],
};

export async function transcribeWithGemini(audio: Buffer, type: string, cfg: TranscriptConfig, fetchImpl: typeof fetch = fetch): Promise<TranscriptResult> {
  if (!audio.length) throw new Error("The recording file is empty");
  if (audio.length > MAX_GEMINI_BYTES) throw new Error("The recording is larger than Gemini's 14 MB limit (about 15 minutes)");
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: instructions(cfg.mode) }, { inline_data: { mime_type: geminiMime(type), data: audio.toString("base64") } }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SCHEMA, maxOutputTokens: 60_000, thinkingConfig: { thinkingBudget: 0 } },
  });
  // a model chosen in GEMINI_MODEL is used alone; the default walks the fallback list
  const models = cfg.model === DEFAULT_GEMINI_MODEL ? GEMINI_FALLBACKS : [cfg.model];
  let res: Response | null = null;
  for (const [i, model] of models.entries()) {
    res = await fetchImpl(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": cfg.apiKey }, body, signal: AbortSignal.timeout(180_000),
    });
    if (res.ok) break;
    const last = i === models.length - 1;
    if ((res.status === 404 || res.status === 503 || res.status === 429) && !last) { await res.body?.cancel().catch(() => {}); continue; }
    throw geminiError(res.status, await res.text().catch(() => ""), model);
  }
  const answer = (await res!.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
  if (answer.promptFeedback?.blockReason) throw new Error(`Gemini refused the recording (${String(answer.promptFeedback.blockReason).slice(0, 40)})`);
  const c = answer.candidates?.[0];
  const raw = c?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  let parsed: GeminiTranscript;
  try { parsed = JSON.parse(raw) as GeminiTranscript; } catch {
    throw new Error(c?.finishReason === "MAX_TOKENS" ? "The call is too long for one Gemini answer" : "Gemini returned an unreadable transcript. It is tried again later");
  }
  const lines = Array.isArray(parsed.lines) ? parsed.lines.slice(0, 5000) : [];
  const language = typeof parsed.language === "string" && parsed.language.trim() ? parsed.language.trim().toLowerCase().slice(0, 40) : null;
  const text = cfg.mode === "english" ? null : geminiLines(lines, "text");
  const english = /^(en|english)$/.test(language ?? "") && cfg.mode === "both" ? null : cfg.mode === "original" ? null : geminiLines(lines, "english");
  return { text, textEn: english, language };
}
