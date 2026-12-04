import { pcmToWav } from "./wav";

/**
 * Microsoft Edge "Read Aloud" neural voices (2026-12-04): free, natural Indian-English female
 * voice "Neerja" by default. The office chose this over paid Gemini billing. It is an
 * unofficial service (the one behind Edge's Read Aloud), not offered for business use, and
 * Microsoft may block it at any time: every caller of this module falls back to Exotel's voice.
 *   EDGE_TTS_VOICE  a Microsoft neural voice name (default en-IN-NeerjaNeural)
 * Returns an 8 kHz mono WAV (Edge gives 24 kHz MP3, decoded here).
 */
/** One voice for the whole call, English and Hindi (2026-12-04: the office did not want the voice to change mid-call). Swara speaks both. */
export const DEFAULT_EDGE_VOICE = "hi-IN-SwaraNeural";

export const DEFAULT_EDGE_VOICE_HI = DEFAULT_EDGE_VOICE;
/** Text in Devanagari is Hindi: read by the Hindi voice (2026-12-04). */
export const isHindiScript = (text: string) => /[ऀ-ॿ]/.test(text);

/** The voice for this text: the Hindi voice for Devanagari, else the main one. */
export function edgeVoice(env: Record<string, string | undefined> = process.env, text = ""): string {
  const hindi = isHindiScript(text);
  // EDGE_TTS_VOICE_HI only if set on purpose: otherwise Hindi uses the same voice as everything else
  const v = (hindi ? env.EDGE_TTS_VOICE_HI?.trim() || env.EDGE_TTS_VOICE : env.EDGE_TTS_VOICE)?.trim() || DEFAULT_EDGE_VOICE;
  if (!/^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$/.test(v)) throw new Error(`${hindi ? "EDGE_TTS_VOICE_HI" : "EDGE_TTS_VOICE"} must be a Microsoft neural voice name such as ${hindi ? DEFAULT_EDGE_VOICE_HI : DEFAULT_EDGE_VOICE}`);
  return v;
}

/** Float samples (-1..1) -> 16-bit little-endian PCM. */
export function floatToPcm16(samples: Float32Array): Buffer {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  return out;
}

/** MP3 -> 8 kHz WAV. */
export async function mp3ToWav(mp3: Buffer): Promise<Buffer> {
  const { MPEGDecoder } = await import("mpg123-decoder");
  const dec = new MPEGDecoder();
  await dec.ready;
  try {
    const { channelData, sampleRate, samplesDecoded } = dec.decode(new Uint8Array(mp3));
    if (!samplesDecoded || !channelData[0]) throw new Error("The voice service returned no audio");
    return pcmToWav(floatToPcm16(channelData[0].subarray(0, samplesDecoded)), sampleRate);
  } finally { dec.free(); }
}

/** Speak `text` with the Edge voice. Throws with a readable reason on failure or after `timeoutMs`. */
export async function synthesizeEdge(text: string, opts: { timeoutMs?: number; env?: Record<string, string | undefined> } = {}): Promise<Buffer> {
  const t = text.trim();
  if (!t || t.length > 1500) throw new Error("Text to speak must be 1-1500 characters");
  const voice = edgeVoice(opts.env, t);
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import("msedge-tts");
  const tts = new MsEdgeTTS();
  const work = (async () => {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(t);
    const chunks: Buffer[] = [];
    await new Promise<void>((res, rej) => {
      audioStream.on("data", (c: Buffer) => chunks.push(c));
      audioStream.on("end", () => res());
      audioStream.on("error", rej);
    });
    if (!chunks.length) throw new Error("The Edge voice service returned no audio");
    return mp3ToWav(Buffer.concat(chunks));
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("The Edge voice service did not answer in time")), opts.timeoutMs ?? 20_000); })]);
  } finally {
    clearTimeout(timer);
    try { tts.close(); } catch { /* already closed */ }
  }
}
