import { wavHeader } from "../voice/wav";

/**
 * A short soft beep (2026-12-04): what the Gather plays when the menu itself is spoken by a
 * Greeting applet ("menu as a message", see menuViaGreeting). Callers press their key after it.
 * 8 kHz 16-bit mono like the hold tone; made once per process.
 */
export const BEEP_PATH = "/api/exotel/beep.wav";
let cached: Buffer | null = null;
export function beepWav(): Buffer {
  if (cached) return cached;
  const rate = 8000, ms = 350, n = Math.round((rate * ms) / 1000), lead = Math.round(rate * 0.15);
  const data = Buffer.alloc((lead + n) * 2); // 150 ms of silence, then the beep
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, i / 160, (n - i) / 160); // soft start and end, no clicks
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 880 * i) / rate) * 9000 * fade), (lead + i) * 2);
  }
  cached = Buffer.concat([wavHeader(data.length, rate), data]);
  return cached;
}
export function beepUrl(base = process.env.APP_BASE_URL): string | null {
  const b = base?.trim().replace(/\/+$/, "");
  return b && /^https:\/\/[^\s/]+/.test(b) ? `${b}${BEEP_PATH}` : null;
}

/**
 * "Menu as a message" (2026-12-04): the welcome, menu and offers are spoken by the Greeting
 * applet in front of the Gather (Exotel's other voice, which the office prefers), and the Gather
 * only plays the beep and collects the key. Callers can't press a key while the menu is spoken.
 * Needs the flow change in docs/exotel-integration.md and EXOTEL_MENU_VIA_GREETING=on.
 */
export const menuViaGreeting = (env: Record<string, string | undefined> = process.env) =>
  env.EXOTEL_MENU_VIA_GREETING?.trim().toLowerCase() === "on" && !!beepUrl(env.APP_BASE_URL);
