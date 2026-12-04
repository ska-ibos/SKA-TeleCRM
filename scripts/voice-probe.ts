/**
 * Read-only check (2026-12-04): which IVR sentences have a voice clip and which are missing.
 * npx tsx --env-file=.env scripts/voice-probe.ts
 */
import { getStore } from "../src/lib/data/store";
import { voiceTexts } from "../src/lib/voice/voice-warm";
import { clipKey, storageClips } from "../src/lib/voice/voice.service";

async function main() {
  const store = await getStore();
  const texts = await voiceTexts(store);
  const clips = await storageClips();
  const missing: string[] = [];
  for (const t of texts) if (!(await clips.has(clipKey(t)))) missing.push(t);
  console.log(`texts ${texts.length}, missing ${missing.length}`);
  for (const t of missing.slice(0, 15)) console.log(" -", t.slice(0, 90));
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
