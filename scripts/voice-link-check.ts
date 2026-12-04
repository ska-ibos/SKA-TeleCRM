/**
 * Read-only check (2026-12-04): a signed link to a stored voice clip downloads quickly from the
 * Supabase Storage CDN (the link itself is not printed).
 * npx tsx --env-file=.env scripts/voice-link-check.ts
 */
import { storageClips } from "../src/lib/voice/voice.service";

async function main() {
  const clips = await storageClips();
  const name = "bf2fbb39c804cbdf4e1d";
  const url = await clips.directUrl!(name);
  if (!url) throw new Error("no signed link");
  for (let i = 1; i <= 3; i++) {
    const t = Date.now();
    const r = await fetch(url);
    const b = Buffer.from(await r.arrayBuffer());
    console.log(`try ${i}: ${r.status} ${r.headers.get("content-type")} ${b.length} bytes, RIFF=${b.toString("ascii", 0, 4) === "RIFF"}, ${Date.now() - t} ms, cache=${r.headers.get("cf-cache-status")}`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
