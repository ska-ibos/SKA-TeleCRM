import { holdToneWav } from "@/lib/telephony/hold-tone";

/**
 * TeleCRM's hold tone (see lib/telephony/hold-tone.ts). Public on purpose: Exotel fetches it
 * without our token while a phone rings, and the file holds nothing private. Same bytes every
 * time, so Exotel and browsers may cache it.
 */
const headers = () => ({
  "content-type": "audio/wav",
  "content-length": String(holdToneWav().length),
  "cache-control": "public, max-age=86400",
  "accept-ranges": "none",
});

export function GET() {
  return new Response(new Uint8Array(holdToneWav()), { headers: headers() });
}
export function HEAD() {
  return new Response(null, { headers: headers() });
}
