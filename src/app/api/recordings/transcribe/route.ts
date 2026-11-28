import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx } from "@/lib/api/context";
import { transcribeSchema } from "@/lib/validations";
import { AppError, notFound } from "@/lib/data/types";
import { canHearRecording, scopeFor } from "@/lib/services/access.service";
import { audit } from "@/lib/services/audit.service";
import { archiveRecordings, transcribeRecording } from "@/lib/services/recording.service";
import { transcriptProblem } from "@/lib/transcription/groq";
import type { Recording } from "@/lib/services/call.service";
import type { Call } from "@/types";

/** Groq usually needs 5-30 s; long calls also need the Drive copy first. */
export const maxDuration = 60;

/**
 * Transcribe a recording now (the call page asks for this when it shows a recording without a
 * transcript). Copies the recording to Drive first when that has not happened yet, so the
 * transcript lands next to it. Only people who may hear the recording may do this.
 */
export const POST = api(async (req) => {
  const { store, user } = await apiCtx();
  const input = transcribeSchema.parse(await readJson(req));
  const rec = await store.get<Recording>("recordings", input.recording_id);
  if (!rec) throw notFound("Recording");
  const call = await store.get<Call>("calls", rec.call_id);
  if (!call || !canHearRecording(user, await scopeFor(store, user), call)) throw notFound("Recording");
  const problem = transcriptProblem();
  if (problem) throw new AppError(503, "transcripts_off", problem === "not configured"
    ? "Transcripts are not set up: add GROQ_API_KEY to the server's .env and restart TeleCRM"
    : problem);

  if (!rec.storage_path && rec.provider_url) await archiveRecordings(store, { ids: [rec.id] }).catch(() => null); // best effort
  const res = await transcribeRecording(store, rec.id, { retry: input.retry });
  if (res.status === "done" || input.retry) await audit(store, user.memberId, "transcribe_recording", "call", call.id, { recording_id: rec.id, status: res.status });
  return ok(res);
}, { limit: 20 });
