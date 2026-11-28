import { api, ok } from "@/lib/utils/response";
import { assertCron } from "@/lib/api/cron";
import { getStore } from "@/lib/data/store";
import { archiveRecordings, transcribeRecordings } from "@/lib/services/recording.service";

/** Downloads from Exotel, uploads to Drive and transcription can take a while for long calls. */
export const maxDuration = 60;

/**
 * Copy new call recordings to Google Drive, then transcribe them (Groq) and save the
 * transcripts next to them. Call every 10 minutes with `Authorization: Bearer <CRON_SECRET>`
 * (see docs/recordings-google-drive.md and docs/call-transcripts.md). Safe to call often: each
 * recording is copied and transcribed once.
 */
const handler = api(async (req) => {
  assertCron(req);
  const store = await getStore();
  const recordings = await archiveRecordings(store, { limit: 10 });
  const transcripts = await transcribeRecordings(store, { limit: 3 }).catch((e: Error) => ({ error: e.message }));
  return ok({ ...recordings, transcripts });
}, { limit: 30 });
export const GET = handler;
export const POST = handler;
