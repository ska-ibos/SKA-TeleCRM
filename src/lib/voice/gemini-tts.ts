import { pcmToWav } from "./wav";

/**
 * Gemini text-to-speech (2026-12-02): a natural, warm voice for what callers hear, instead of
 * Exotel's robotic one. Uses the same GEMINI_API_KEY as transcripts.
 *   GEMINI_TTS_VOICE  prebuilt voice name (default "Sulafat", a warm female voice; "Kore" as fallback)
 *   GEMINI_TTS_MODEL  a text-to-speech model; default: the first "*tts*" model the key offers
 * Returns an 8 kHz mono WAV, the format Exotel plays.
 */
export const DEFAULT_TTS_VOICE = "Sulafat";
const FALLBACK_VOICE = "Kore";
const STYLE = "Say in a warm, friendly, calm and clear voice, like a polite receptionist at an Indian office: ";
const API = "https://generativelanguage.googleapis.com/v1beta";

export function ttsConfig(env: Record<string, string | undefined> = process.env) {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const voice = env.GEMINI_TTS_VOICE?.trim() || DEFAULT_TTS_VOICE;
  if (!/^[A-Za-z]{2,30}$/.test(voice)) throw new Error("GEMINI_TTS_VOICE must be a Gemini voice name such as Sulafat or Kore");
  const model = env.GEMINI_TTS_MODEL?.trim() || null;
  if (model && !/^[a-z0-9.\-]{3,80}$/.test(model)) throw new Error("GEMINI_TTS_MODEL is not a valid model name");
  return { key, voice, model };
}

let discovered: { at: number; models: string[] } | null = null;
/** Text-to-speech models this key may use, flash first (looked up once an hour). */
async function ttsModels(key: string, fetcher: typeof fetch): Promise<string[]> {
  if (discovered && Date.now() - discovered.at < 3_600_000) return discovered.models;
  const r = await fetcher(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`Gemini model list failed (${r.status})`);
  const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const models = (j.models ?? []).map((m) => m.name.replace(/^models\//, "")).filter((n) => /tts/i.test(n))
    .sort((a, b) => Number(/pro/.test(a)) - Number(/pro/.test(b)) || b.localeCompare(a));
  if (!models.length) throw new Error("This Gemini key offers no text-to-speech model");
  discovered = { at: Date.now(), models };
  return models;
}
export const forgetTtsModels = () => { discovered = null; };

/** Speak `text` with the configured voice. Throws with a readable reason on failure. */
export async function synthesize(text: string, opts: { fetcher?: typeof fetch; timeoutMs?: number; env?: Record<string, string | undefined> } = {}): Promise<Buffer> {
  const cfg = ttsConfig(opts.env);
  if (!cfg) throw new Error("GEMINI_API_KEY is not set");
  const t = text.trim();
  if (!t || t.length > 1500) throw new Error("Text to speak must be 1-1500 characters");
  const fetcher = opts.fetcher ?? fetch;
  const models = cfg.model ? [cfg.model] : (await ttsModels(cfg.key, fetcher)).slice(0, 2);
  let last: Error | null = null;
  for (const model of models) {
    for (const voice of cfg.voice === FALLBACK_VOICE ? [cfg.voice] : [cfg.voice, FALLBACK_VOICE]) {
      const r = await fetcher(`${API}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": cfg.key, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: STYLE + t }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
      if (r.ok) {
        const j = (await r.json()) as { candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[] };
        const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
        if (!part?.data) { last = new Error(`Gemini ${model} returned no audio`); continue; }
        const rate = Number(/rate=(\d+)/.exec(part.mimeType ?? "")?.[1] ?? 24000);
        return pcmToWav(Buffer.from(part.data, "base64"), rate);
      }
      last = new Error(`Gemini text-to-speech ${model}/${voice} failed (${r.status})`);
      if (r.status === 401 || r.status === 403) throw new Error("Google rejected GEMINI_API_KEY for text-to-speech");
      if (r.status === 429) throw new Error("Gemini text-to-speech quota used up for now (429). Turn on billing in Google AI Studio for more");
      if (r.status !== 400) break; // 400 = unknown voice: try the fallback voice; others: next model
    }
  }
  throw last ?? new Error("Gemini text-to-speech failed");
}
