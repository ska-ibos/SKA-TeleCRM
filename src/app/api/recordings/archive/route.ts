import { api, ok } from "@/lib/utils/response";
import { assertCron } from "@/lib/api/cron";
import { getStore } from "@/lib/data/store";
import { archiveRecordings } from "@/lib/services/recording.service";

/** Downloads from Exotel and uploads to Drive can take a while for long calls. */
export const maxDuration = 60;

/**
 * Copy new call recordings to Google Drive. Call every 10 minutes with
 * `Authorization: Bearer <CRON_SECRET>` (Supabase pg_cron + pg_net, see
 * docs/recordings-google-drive.md). Safe to call often: each recording is copied once.
 */
const handler = api(async (req) => {
  assertCron(req);
  return ok(await archiveRecordings(await getStore(), { limit: 10 }));
}, { limit: 30 });
export const GET = handler;
export const POST = handler;
