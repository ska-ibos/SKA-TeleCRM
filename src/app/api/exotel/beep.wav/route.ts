import { beepWav } from "@/lib/telephony/beep";

/** The beep after the spoken menu (lib/telephony/beep.ts). Public like the hold tone; same bytes every time. */
const headers = () => ({ "content-type": "audio/wav", "content-length": String(beepWav().length), "cache-control": "public, max-age=86400", "accept-ranges": "none" });
export function GET() { return new Response(new Uint8Array(beepWav()), { headers: headers() }); }
export function HEAD() { return new Response(null, { headers: headers() }); }
