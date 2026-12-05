/**
 * Load the emergency voice files into Vercel's CDN (2026-12-05): the menu and "please stay on the
 * line" that calls get when the database is too slow, so they never need the database. Run after a
 * deploy or after changing IVR messages:  npx tsx scripts/voice-cdn-warm.ts
 */
import * as Flow from "../src/lib/telephony/exotel.flow";

process.env.EXOTEL_NATURAL_VOICE = "on";
process.env.APP_BASE_URL ||= "https://ska-telecrm.vercel.app";

async function main() {
  const g = Flow.fallbackGather(), s = Flow.fallbackSay();
  const urls = [g.gather_prompt.audio_url, g.repeat_gather_prompt.audio_url, s.gather_prompt.audio_url].filter((u): u is string => !!u);
  for (const u of urls) {
    for (let i = 1; i <= 2; i++) {
      const t = Date.now();
      const r = await fetch(u);
      const b = Buffer.from(await r.arrayBuffer());
      console.log(`${u.split("/").pop()!.slice(0, 24)}… ${r.status} ${b.length} bytes ${Date.now() - t} ms cache=${r.headers.get("x-vercel-cache")}`);
    }
  }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
