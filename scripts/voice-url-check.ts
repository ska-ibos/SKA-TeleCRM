/**
 * Read-only check (2026-12-04): build the audio address the menu Gather answers (English menu,
 * no welcome) and fetch it like Exotel does, timing it.
 * npx tsx --env-file=.env scripts/voice-url-check.ts
 */
import { getStore } from "../src/lib/data/store";
import { loadRoutingConfig } from "../src/lib/routing/department.service";
import { menuPrompt } from "../src/lib/routing/routing.engine";
import { speakable } from "../src/lib/utils/speech";
import { clipKey } from "../src/lib/voice/voice.service";

async function main() {
  const cfg = await loadRoutingConfig(await getStore());
  const parts = [speakable(menuPrompt(cfg.prompts, undefined))];
  const url = `https://ska-telecrm.vercel.app/api/exotel/voice/${parts.map((p) => clipKey(p)).join("-")}.wav`;
  for (let i = 1; i <= 3; i++) {
    const t = Date.now();
    const r = await fetch(url);
    const b = Buffer.from(await r.arrayBuffer());
    console.log(`try ${i}: ${r.status} ${r.headers.get("content-type")} ${b.length} bytes, ${(b.length - 44) / 16000} s audio, ${Date.now() - t} ms, cache=${r.headers.get("x-vercel-cache")}`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
