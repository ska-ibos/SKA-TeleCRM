import { api } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { uuid } from "@/lib/validations";
import { AppError, notFound } from "@/lib/data/types";
import { isSupabaseConfigured } from "@/lib/data/store";
import { canHearRecording, scopeFor } from "@/lib/services/access.service";
import { audit } from "@/lib/services/audit.service";
import { RECORDINGS_BUCKET, exotelAuthHeader } from "@/lib/services/recording.service";
import { driveFileId, getDrive, isDrivePath } from "@/lib/storage/google-drive";
import type { Recording } from "@/lib/services/call.service";
import type { Call } from "@/types";

/**
 * Play a recording (spec §8.7, §13: admin, the department's manager, or the person who
 * handled the call). Copies on Google Drive are streamed through the server; older copies in
 * private Supabase Storage are served through a 5-minute signed URL; otherwise the Exotel file
 * is streamed through the server (Exotel's secure recordings need the API key), so Drive and
 * Exotel URLs never reach the browser.
 */
export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  const rec = await store.get<Recording>("recordings", uuid.parse(param(req, "id")));
  if (!rec) throw notFound("Recording");
  const call = await store.get<Call>("calls", rec.call_id);
  if (!call || !canHearRecording(user, await scopeFor(store, user), call)) throw notFound("Recording");
  await audit(store, user.memberId, "play_recording", "call", call.id, { recording_id: rec.id });

  const range = req.headers.get("range");
  const driveId = driveFileId(rec.storage_path);
  if (isDrivePath(rec.storage_path) && !driveId) throw new AppError(500, "bad_recording", "This recording's Google Drive id is damaged");
  if (driveId) {
    const drive = getDrive();
    if (!drive) throw new AppError(503, "drive_not_configured", "Recordings are on Google Drive, but Google Drive is not configured on the server");
    const res = await drive.download(driveId, range).catch(() => null);
    if (!res) throw new AppError(502, "recording_unavailable", "The recording could not be opened from Google Drive. It may have been moved or deleted there.");
    return streamAudio(res);
  }

  if (rec.storage_path && isSupabaseConfigured()) {
    const { createAdminClient } = await import("@/lib/supabase/server");
    const { data, error } = await createAdminClient().storage.from(RECORDINGS_BUCKET).createSignedUrl(rec.storage_path, 300);
    if (error || !data) throw new AppError(502, "storage_error", "The archived recording could not be opened");
    return Response.redirect(data.signedUrl, 302);
  }
  if (!rec.provider_url) throw notFound("Recording file");

  const headers: Record<string, string> = {};
  const auth = exotelAuthHeader(rec.provider_url);
  if (auth) headers.authorization = auth;
  if (range) headers.range = range;
  const res = await fetch(rec.provider_url, { headers, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res || (!res.ok && res.status !== 206)) throw new AppError(502, "recording_unavailable", "The recording is not available from Exotel yet. Try again in a few minutes.");
  return streamAudio(res);
}, { limit: 120 });

/** Pass an audio response through without caching, keeping the headers that make seeking work. */
function streamAudio(res: Response) {
  const out = new Headers({ "cache-control": "private, no-store", "content-type": res.headers.get("content-type") ?? "audio/mpeg" });
  for (const h of ["content-length", "content-range", "accept-ranges"]) { const v = res.headers.get(h); if (v) out.set(h, v); }
  return new Response(res.body, { status: res.status, headers: out });
}
