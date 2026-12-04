/**
 * Make every IVR voice clip now (2026-12-04), e.g. before switching the voice, so no call falls
 * back to Exotel's voice while the background job catches up. Writes to the tc-voice bucket.
 * npx tsx --env-file=.env scripts/voice-warm.ts
 */
import { getStore } from "../src/lib/data/store";
import { voicePrompts, voiceTexts } from "../src/lib/voice/voice-warm";
import { makeClips, prejoin, storageClips, voiceId } from "../src/lib/voice/voice.service";

async function main() {
  const store = await getStore();
  const texts = await voiceTexts(store);
  console.log(`voice ${voiceId()}, ${texts.length} sentences`);
  const clips = await storageClips();
  let total = 0;
  for (let round = 0; round < 20; round++) {
    const r = await makeClips(clips, texts, { limit: 25 });
    total += r.made;
    console.log(`round ${round + 1}: made ${r.made}${r.errors ? `, errors: ${r.errors.join(" | ")}` : ""}`);
    if (!r.made) break;
  }
  console.log(`done, made ${total}`);
  console.log(`joined ${await prejoin(clips, await voicePrompts(store), { limit: 500 })} whole prompts`);
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
