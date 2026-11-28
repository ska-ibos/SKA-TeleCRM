/**
 * TeleCRM's own hold tone (2026-11-27): a calm chime melody that Exotel plays to the caller
 * while phones ring (Connect `music_on_hold: custom_tone`), so callers never sit in silence.
 * Generated in code (no audio file in the repo, no copyright question): 16 s loop of soft
 * arpeggios over C - Am - F - G, as 8 kHz, 16-bit, mono WAV, the format Exotel recommends.
 * Served publicly at /api/exotel/hold-tone.wav (it contains nothing private).
 */

export const HOLD_TONE_PATH = "/api/exotel/hold-tone.wav";
const RATE = 8000;
const SECONDS = 16;

/** Note frequencies (Hz). */
const N = { C4: 261.63, E4: 329.63, G4: 392.0, A4: 440.0, C5: 523.25, E5: 659.25, F4: 349.23, D5: 587.33, B4: 493.88, A3: 220.0, F3: 174.61, G3: 196.0, C3: 130.81 };
/** One bar per chord: bass note + 8 arpeggio notes (every 0.5 s). */
const BARS: { bass: number; notes: number[] }[] = [
  { bass: N.C3, notes: [N.C4, N.E4, N.G4, N.C5, N.E5, N.C5, N.G4, N.E4] },
  { bass: N.A3, notes: [N.A4, N.C5, N.E5, N.C5, N.A4, N.E4, N.A4, N.C5] },
  { bass: N.F3, notes: [N.F4, N.A4, N.C5, N.F4 * 2, N.C5, N.A4, N.F4, N.A4] },
  { bass: N.G3, notes: [N.G4, N.B4, N.D5, N.G4 * 2, N.B4, N.G4, N.D5, N.B4] },
];

let cached: Buffer | null = null;

/** The WAV file (built once per server process). */
export function holdToneWav(): Buffer {
  if (cached) return cached;
  const total = RATE * SECONDS;
  const samples = new Float32Array(total);
  const add = (freq: number, start: number, dur: number, amp: number, decay: number) => {
    const s0 = Math.floor(start * RATE), len = Math.floor(dur * RATE);
    for (let i = 0; i < len; i++) {
      const idx = (s0 + i) % total; // wrap, so the loop is seamless
      const t = i / RATE;
      const attack = Math.min(1, t / 0.01); // no clicks
      const env = attack * Math.exp(-t / decay);
      // sine plus a little 2nd harmonic: a soft bell / electric-piano colour
      samples[idx] += amp * env * (Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t));
    }
  };
  BARS.forEach((bar, b) => {
    const t0 = b * 4;
    add(bar.bass, t0, 4, 0.18, 1.6); // warm bass under each bar
    bar.notes.forEach((f, i) => add(f, t0 + i * 0.5, 1.4, 0.14, 0.45));
  });
  // normalise to a calm level (peak 40 % of full scale)
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const gain = peak ? 0.4 / peak : 0;

  const data = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] * gain)) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  cached = Buffer.concat([h, data]);
  return cached;
}

/** Public https address of the tone for Exotel, or null when APP_BASE_URL is not an https address. */
export function holdToneUrl(base = process.env.APP_BASE_URL): string | null {
  const b = base?.trim().replace(/\/+$/, "");
  return b && /^https:\/\/[^\s/]+/.test(b) ? `${b}${HOLD_TONE_PATH}` : null;
}
