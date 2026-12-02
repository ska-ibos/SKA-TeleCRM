import { api, ok } from "@/lib/utils/response";
import { assertCron } from "@/lib/api/cron";
import { logRun, runJobsOnce } from "@/lib/jobs/background";

/**
 * The background jobs as one scheduled route (2026-11-30), for Vercel, where nothing runs
 * between requests: close Exotel calls whose end was never reported, send due WhatsApp
 * reminders (only when SendBuddy is set up), copy new recordings to Drive, transcribe them.
 * On the office PC the same run happens in-process every 3 minutes (src/lib/jobs/background.ts).
 *
 * Scheduled every 2 minutes in vercel.json ("jobs"); called with
 * `Authorization: Bearer <CRON_SECRET>`. Safe to run often or twice: every part claims its work.
 */
export const maxDuration = 300; // transcripts can take a minute or two per recording

const handler = api(async (req) => {
  assertCron(req);
  const out = await runJobsOnce();
  logRun(out as Record<string, unknown>); // runs that did something or failed show in the Vercel logs
  return ok(out);
}, { limit: 60 });

export const GET = handler;
export const POST = handler;
