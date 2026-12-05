/**
 * Save the current IVR settings (wording, office hours, hold music) into the app (2026-12-05), so
 * the emergency answers used when the shared database is too slow speak the office's real menu,
 * never the built-in defaults. Holds no secrets. Run after changing IVR messages in Settings:
 * npx tsx --env-file=.env scripts/ivr-snapshot.ts   (then commit and deploy)
 */
import { writeFileSync } from "node:fs";
import { getStore } from "../src/lib/data/store";
import { loadRoutingConfig } from "../src/lib/routing/department.service";

async function main() {
  const cfg = await loadRoutingConfig(await getStore());
  const snap = { saved_at: new Date().toISOString(), prompts: cfg.prompts, office_hours: cfg.office_hours, hold_queue: cfg.hold_queue };
  writeFileSync("src/lib/routing/ivr-snapshot.json", `${JSON.stringify(snap, null, 2)}\n`);
  console.log(`saved IVR settings snapshot (${Object.keys(cfg.prompts).length} messages)`);
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
