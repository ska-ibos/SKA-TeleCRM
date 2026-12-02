/**
 * WAV helpers for the natural voice (2026-12-02). Exotel plays 8 kHz, 16-bit, mono PCM WAV.
 * Gemini text-to-speech returns raw 16-bit mono PCM (24 kHz), so it is low-passed and
 * resampled to 8 kHz here, and the clips of one prompt are joined into one file.
 */
export const WAV_RATE = 8000;

/** A 44-byte RIFF header for 16-bit mono PCM. */
export function wavHeader(dataBytes: number, rate = WAV_RATE): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + dataBytes, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}

/** 16-bit little-endian mono PCM at `fromRate` -> the same at 8 kHz (box-filtered, then linear interpolation). */
export function resamplePcm16(pcm: Buffer, fromRate: number, toRate = WAV_RATE): Buffer {
  const n = Math.floor(pcm.length / 2);
  if (!n || fromRate === toRate) return Buffer.from(pcm.subarray(0, n * 2));
  const src = new Float64Array(n);
  for (let i = 0; i < n; i++) src[i] = pcm.readInt16LE(i * 2);
  // simple low-pass before downsampling: moving average over the decimation step
  const w = Math.max(1, Math.round(fromRate / toRate));
  const smooth = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += src[i];
    if (i >= w) acc -= src[i - w];
    smooth[i] = acc / Math.min(i + 1, w);
  }
  const outN = Math.floor((n * toRate) / fromRate);
  const out = Buffer.alloc(outN * 2);
  for (let j = 0; j < outN; j++) {
    const x = (j * fromRate) / toRate, i = Math.floor(x), f = x - i;
    const v = smooth[i] * (1 - f) + (smooth[Math.min(i + 1, n - 1)] ?? 0) * f;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), j * 2);
  }
  return out;
}

/** The PCM samples of a WAV this module wrote (header skipped). */
export function pcmOf(wav: Buffer): Buffer {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error("Not a WAV file");
  return wav.subarray(44);
}

/** One WAV from several 8 kHz clips, with a short pause between them. */
export function joinWav(clips: Buffer[], pauseMs = 250): Buffer {
  const pause = Buffer.alloc(Math.round((WAV_RATE * pauseMs) / 1000) * 2);
  const parts = clips.flatMap((c, i) => (i ? [pause, pcmOf(c)] : [pcmOf(c)]));
  const data = Buffer.concat(parts);
  return Buffer.concat([wavHeader(data.length), data]);
}

/** Raw PCM -> an 8 kHz WAV file. */
export const pcmToWav = (pcm: Buffer, fromRate: number) => {
  const data = resamplePcm16(pcm, fromRate);
  return Buffer.concat([wavHeader(data.length), data]);
};
