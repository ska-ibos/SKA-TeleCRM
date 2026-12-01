import type { Store } from "../data/types";
import type { Call, Client, TeamMember } from "@/types";
import type { Recording } from "./call.service";
import * as Engine from "../routing/routing.engine";
import type { TelephonyProvider } from "../telephony/provider.interface";
import { saveRecording } from "../telephony/exotel.flow";
import { loadRoutingConfig } from "../routing/department.service";
import { type DriveClient, MAX_RECORDING_BYTES, driveFileId, drivePath, getDrive, safeName } from "../storage/google-drive";
import { isSupabaseConfigured } from "../data/store";
import { type TranscriptConfig, transcribe, transcriptConfig } from "../transcription/groq";
import { fmtDateTime } from "../utils/date";

/** Private bucket created by migration 20261119000001. Older recordings archived before the switch to Google Drive live here. */
export const RECORDINGS_BUCKET = "telecrm-recordings";

const exotelEnv = () => {
  const e = process.env;
  return {
    sid: e.EXOTEL_ACCOUNT_SID?.trim(), key: e.EXOTEL_API_KEY?.trim(), token: e.EXOTEL_API_TOKEN?.trim(),
    host: e.EXOTEL_SUBDOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
  };
};

/** Exotel-hosted recording files may need the API key (secure recordings). Never sent anywhere else. */
export function exotelAuthHeader(url: string): string | null {
  const { key, token } = exotelEnv();
  let host = "";
  try { host = new URL(url).hostname; } catch { return null; }
  if (!key || !token || !/(^|\.)exotel\.(com|in)$/.test(host)) return null;
  return `Basic ${Buffer.from(`${key}:${token}`).toString("base64")}`;
}

/**
 * Content type to store a downloaded recording under, or null when the response is not audio
 * (e.g. an HTML error page). Generic binary types are treated as MP3, Exotel's format.
 */
export function recordingType(header: string | null): string | null {
  const t = (header ?? "").split(";")[0].trim().toLowerCase();
  if (!t || t === "application/octet-stream" || t === "binary/octet-stream") return "audio/mpeg";
  return /^audio\/[a-z0-9.+-]+$/.test(t) ? t : null;
}

/** Date and time of a call in the office time zone: { date: "2026-11-23", time: "14-05" }. */
export function localStamp(iso: string, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}-${parts.minute}` };
}

/**
 * Where a recording goes on Drive: <client> / <agent> / <date> / <file>.
 * - client: the client's name; unknown callers get "Unknown caller <number>";
 * - agent: who talked to the client (answered the inbound call, or placed the outbound one);
 *   voicemails go under "Voicemail", calls nobody answered under "No agent";
 * - date and time in the office time zone.
 */
export function drivePlacement(r: Pick<Recording, "id" | "kind">, call: Call, clientName: string | null, agentName: string | null, timeZone: string, ext: string) {
  const other = call.direction === "inbound" ? call.from_number : call.to_number;
  const { date, time } = localStamp(call.started_at, timeZone);
  const agent = r.kind === "voicemail" ? "Voicemail" : agentName ?? "No agent";
  const what = r.kind === "voicemail" ? "voicemail" : call.direction;
  return {
    folders: [safeName(clientName ?? `Unknown caller ${other}`), safeName(agent), date],
    // the recording id keeps two recordings in the same minute apart, and lets a retry find its own upload
    file: safeName(`${date} ${time} ${what} ${other} ${r.id.slice(0, 8)}.${ext}`),
  };
}

/**
 * Copy Exotel recordings to the Google Drive folder (Exotel keeps them ~6 months).
 * Runs from /api/recordings/archive (every few minutes) and the daily maintenance cron. Each
 * file is downloaded once and its Drive id saved; failures (e.g. Exotel has not finished the
 * file yet) are retried on the next run. A retry first looks for the file it may already have
 * uploaded, so a crash between upload and save does not create a second copy.
 * Recordings archived to Supabase Storage before the switch stay there (nothing is deleted).
 */
/** Download a recording file from Exotel (with the API key for secure recordings). */
async function downloadExotel(url: string, get: typeof fetch): Promise<{ data: Buffer; type: string }> {
  if (!/^https:\/\//.test(url)) throw new Error("recording link is not https");
  const headers: Record<string, string> = {};
  const auth = exotelAuthHeader(url);
  if (auth) headers.authorization = auth;
  const res = await get(url, { headers, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Exotel answered HTTP ${res.status}${res.status === 404 ? " (the recording may not be ready yet)" : ""}`);
  return readAudio(res, "Exotel");
}

async function readAudio(res: Response, from: string): Promise<{ data: Buffer; type: string }> {
  const type = recordingType(res.headers.get("content-type"));
  if (!type) throw new Error(`${from} did not return audio (content type "${res.headers.get("content-type")?.slice(0, 60)}")`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_RECORDING_BYTES) throw new Error("recording is larger than 100 MB");
  const data = Buffer.from(await res.arrayBuffer());
  if (!data.length) throw new Error(`${from} returned an empty file`);
  if (data.length > MAX_RECORDING_BYTES) throw new Error("recording is larger than 100 MB");
  return { data, type };
}

/** The recording's audio: the Drive copy, else the Exotel file, else an old Supabase Storage copy. */
export async function recordingAudio(r: Recording, opts: { drive?: DriveClient | null; fetchImpl?: typeof fetch } = {}): Promise<{ data: Buffer; type: string }> {
  const driveId = driveFileId(r.storage_path);
  if (driveId) {
    const drive = opts.drive === undefined ? getDrive() : opts.drive;
    if (!drive) throw new Error("the recording is on Google Drive, but Google Drive is not configured");
    const res = await drive.download(driveId);
    return readAudio(res, "Google Drive");
  }
  if (r.provider_url) return downloadExotel(r.provider_url, opts.fetchImpl ?? fetch);
  if (r.storage_path && isSupabaseConfigured()) {
    const { createAdminClient } = await import("@/lib/supabase/server");
    const { data, error } = await createAdminClient().storage.from(RECORDINGS_BUCKET).download(r.storage_path);
    if (error || !data) throw new Error("the archived recording could not be opened");
    return { data: Buffer.from(await data.arrayBuffer()), type: data.type || "audio/mpeg" };
  }
  throw new Error("this recording has no file");
}

/** Client and agent names for a recording's Drive folder (see drivePlacement). */
async function placementFor(store: Store, r: Pick<Recording, "id" | "kind">, call: Call, ext: string) {
  const { office_hours } = await loadRoutingConfig(store);
  const agentId = call.direction === "outbound" ? call.initiated_by ?? call.answered_agent_id : call.answered_agent_id;
  const [client, agent] = await Promise.all([
    call.client_id ? store.get<Client>("clients", call.client_id) : null,
    agentId ? store.get<TeamMember>("team_members", agentId) : null,
  ]);
  return { ...drivePlacement(r, call, client?.name ?? null, agent?.full_name ?? null, office_hours.timezone, ext), clientName: client?.name ?? null, agentName: agent?.full_name ?? null };
}

export async function archiveRecordings(store: Store, opts: { limit?: number; ids?: string[]; drive?: DriveClient | null; fetchImpl?: typeof fetch } = {}) {
  const drive = opts.drive === undefined ? getDrive() : opts.drive;
  if (!drive) return { archived: 0, failed: 0, skipped: "Google Drive not configured" };
  // look every folder up again on each run: someone may have deleted (or moved) folders in Drive
  // since the last run, and then they are created again instead of uploading into the bin
  drive.forgetFolders();
  const get = opts.fetchImpl ?? fetch;
  let pending = await store.list<Recording>("recordings", { eq: { storage_path: null }, notNull: ["provider_url"], order: { column: "created_at" }, limit: opts.ids ? 500 : opts.limit ?? 25 });
  if (opts.ids) pending = pending.filter((r) => opts.ids!.includes(r.id));
  if (!pending.length) return { archived: 0, failed: 0, pending: 0 };
  let archived = 0, failed = 0;
  const errors: string[] = [];
  for (const r of pending) {
    try {
      const call = await store.get<Call>("calls", r.call_id);
      if (!call) throw new Error("call not found");
      const { data, type } = await downloadExotel(r.provider_url!, get);
      const ext = type.includes("wav") ? "wav" : "mp3";
      const place = await placementFor(store, r, call, ext);
      const folder = await drive.folderPath(place.folders);
      const fileId = (await drive.findFile(folder, place.file)) ?? (await drive.upload(folder, place.file, type, data));
      await store.update("recordings", r.id, { storage_path: drivePath(fileId) });
      archived++;
    } catch (e) {
      failed++;
      drive.forgetFolders();
      const msg = (e as Error).message;
      errors.push(`${r.id}: ${msg}`);
      console.error("[recordings] Drive archive failed", r.id, msg);
    }
  }
  return { archived, failed, pending: pending.length, ...(errors.length ? { errors: errors.slice(0, 5) } : {}) };
}

/* ---------------- transcripts (Groq Whisper or Google Gemini, 2026-11-27, docs/call-transcripts.md) ---------------- */

/** Automatic retries stop after this many failures; "Try again" on the call page always works. */
export const MAX_TRANSCRIPT_ATTEMPTS = 8;
/**
 * Wait before the next automatic try, by failures so far (2026-12-01). Before this the job (every
 * 2 minutes) used all tries within about 10 minutes, so a free-tier limit or a slow answer from
 * Gemini left the call without a transcript for good. Now the 8 tries spread over about 22 hours.
 */
const RETRY_AFTER_MIN = [0, 2, 10, 30, 60, 180, 360, 720];
export function transcriptRetryDue(r: Pick<Recording, "transcript_attempts" | "transcript_updated_at">, now: Date): boolean {
  const n = r.transcript_attempts ?? 0;
  if (n >= MAX_TRANSCRIPT_ATTEMPTS) return false;
  if (!r.transcript_updated_at) return true;
  const wait = RETRY_AFTER_MIN[Math.min(n, RETRY_AFTER_MIN.length - 1)] * 60_000;
  return now.getTime() - new Date(r.transcript_updated_at).getTime() >= wait;
}
/** A "working" claim older than this is treated as a crashed run and may be taken over. */
const STALE_CLAIM_MS = 10 * 60_000;

type TranscribeOpts = { drive?: DriveClient | null; fetchImpl?: typeof fetch; cfg?: TranscriptConfig | null; now?: Date; retry?: boolean };

/** The .txt saved next to the recording on Drive: call details, then the transcript(s). */
export function transcriptFile(r: Recording, call: Call, names: { client: string | null; agent: string | null }): string {
  const other = call.direction === "inbound" ? call.from_number : call.to_number;
  const head = [
    "SKA TeleCRM call transcript",
    `Client: ${names.client ?? `Unknown caller ${other}`}`,
    `Number: ${other}`,
    `Agent: ${r.kind === "voicemail" ? "Voicemail" : names.agent ?? "No agent"}`,
    `Call: ${call.direction}, ${fmtDateTime(call.started_at)}`,
    ...(r.transcript_language ? [`Language: ${r.transcript_language}`] : []),
  ];
  const parts = [head.join("\n")];
  if (r.transcript) parts.push(`--- As spoken ---\n${r.transcript}`);
  if (r.transcript_en) parts.push(`--- English ---\n${r.transcript_en}`);
  parts.push("Made automatically by speech recognition (Groq Whisper or Google Gemini); names and numbers may be misheard.");
  return parts.join("\n\n") + "\n";
}

/** Save (or replace the missing) .txt copy next to the recording on Drive. Returns the saved path. */
async function saveTranscriptToDrive(store: Store, r: Recording, drive: DriveClient): Promise<string> {
  const call = await store.get<Call>("calls", r.call_id);
  if (!call) throw new Error("call not found");
  const place = await placementFor(store, r, call, "txt");
  const folder = await drive.folderPath(place.folders);
  const body = Buffer.from(transcriptFile(r, call, { client: place.clientName, agent: place.agentName }), "utf8");
  const fileId = (await drive.findFile(folder, place.file)) ?? (await drive.upload(folder, place.file, "text/plain", body));
  const path = drivePath(fileId);
  await store.update("recordings", r.id, { transcript_drive_path: path });
  return path;
}

/**
 * Transcribe one recording and save the text on the recording (and as a .txt next to it on
 * Drive, when Drive is set up). Safe to call from several places at once: the first caller
 * claims the recording ("working"); others return without calling Groq. A finished transcript
 * is only re-done with `retry` after a failure; a transcript whose Drive copy is missing just
 * gets that copy.
 */
export async function transcribeRecording(store: Store, recordingId: string, opts: TranscribeOpts = {}) {
  const cfg = opts.cfg === undefined ? transcriptConfig() : opts.cfg;
  if (!cfg) return { status: "off" as const, reason: "Transcripts are not set up on the server (GROQ_API_KEY or GEMINI_API_KEY)" };
  const drive = opts.drive === undefined ? getDrive() : opts.drive;
  drive?.forgetFolders(); // folders may have been deleted in Drive since the last run
  const now = opts.now ?? new Date();
  let r = await store.get<Recording>("recordings", recordingId);
  if (!r) throw new Error("recording not found");
  const status = r.transcript_status ?? null;

  if (status === "done") {
    if (drive && !r.transcript_drive_path) {
      await saveTranscriptToDrive(store, r, drive).catch((e) => console.error("[transcripts] Drive copy failed", r!.id, (e as Error).message));
    }
    return { status: "done" as const };
  }
  if (status === "working" && r.transcript_updated_at && now.getTime() - new Date(r.transcript_updated_at).getTime() < STALE_CLAIM_MS) {
    return { status: "working" as const };
  }
  if (status === "failed" && !opts.retry && (r.transcript_attempts ?? 0) >= MAX_TRANSCRIPT_ATTEMPTS) {
    return { status: "failed" as const, reason: r.transcript_error ?? "failed" };
  }
  // claim it: only one caller may send this recording to Groq
  try {
    r = await store.update<Recording>("recordings", r.id,
      { transcript_status: "working", transcript_error: null, transcript_updated_at: now.toISOString(), ...(opts.retry && { transcript_attempts: 0 }) },
      // taking over a stale "working" claim must also match its time, so two takers cannot both win
      { expect: status === "working" ? { transcript_status: status, transcript_updated_at: r.transcript_updated_at ?? null } : { transcript_status: status } });
  } catch {
    return { status: "working" as const }; // someone else claimed it first
  }

  try {
    const { data, type } = await recordingAudio(r, { drive, fetchImpl: opts.fetchImpl });
    const res = await transcribe(data, type, `recording-${r.id.slice(0, 8)}.${type.includes("wav") ? "wav" : "mp3"}`, cfg, opts.fetchImpl);
    if (!res.text && !res.textEn) throw new Error("No speech was recognised in this recording");
    r = await store.update<Recording>("recordings", r.id, {
      transcript: res.text, transcript_en: res.textEn, transcript_language: res.language,
      transcript_status: "done", transcript_error: null, transcript_updated_at: new Date().toISOString(),
    });
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    console.error("[transcripts] failed", r.id, msg);
    await store.update("recordings", r.id, {
      transcript_status: "failed", transcript_error: msg, transcript_attempts: (r.transcript_attempts ?? 0) + 1, transcript_updated_at: (opts.now ?? new Date()).toISOString(),
    });
    return { status: "failed" as const, reason: msg };
  }
  if (drive) {
    // the transcript is saved either way; a missing Drive copy is retried by the next batch run
    await saveTranscriptToDrive(store, r, drive).catch((e) => console.error("[transcripts] Drive copy failed", r!.id, (e as Error).message));
  }
  return { status: "done" as const };
}

/**
 * Batch job (from /api/recordings/archive and the daily maintenance): transcribe recordings
 * that have none yet, retry failures (up to MAX_TRANSCRIPT_ATTEMPTS), and add missing Drive
 * copies. Small batches keep within Groq's free-plan limits (20 requests a minute).
 */
export async function transcribeRecordings(store: Store, opts: Omit<TranscribeOpts, "retry"> & { limit?: number } = {}) {
  const cfg = opts.cfg === undefined ? transcriptConfig() : opts.cfg;
  if (!cfg) return { done: 0, failed: 0, skipped: "GROQ_API_KEY not set" };
  const drive = opts.drive === undefined ? getDrive() : opts.drive;
  const all = await store.list<Recording>("recordings", { order: { column: "created_at" }, limit: 1000 });
  const now = opts.now ?? new Date();
  const todo = all.filter((r) => {
    const s = r.transcript_status ?? null;
    if (s === "done") return !!drive && !r.transcript_drive_path;
    if (s === "failed") return transcriptRetryDue(r, now);
    return !!(r.storage_path || r.provider_url);
  }).slice(0, opts.limit ?? 5);
  let done = 0, failed = 0;
  for (const r of todo) {
    const res = await transcribeRecording(store, r.id, { ...opts, cfg, drive, now }).catch((e) => ({ status: "failed" as const, reason: (e as Error).message }));
    if (res.status === "done") done++; else if (res.status === "failed") failed++;
  }
  return { done, failed, checked: todo.length };
}

/**
 * Close live inbound calls whose caller hung up inside the IVR: Exotel calls none of our URLs
 * then. Asks Exotel's Call Details API for calls still open after `minutes`, and closes them
 * the normal way (hangup -> missed + callback reminder; or completed if they were connected),
 * saving the recording link. The pg_cron job still closes anything left after 6 h.
 * https://developer.exotel.com/docs/voice-v1/api-reference/call-details
 */
export async function closeAbandonedCalls(store: Store, provider: TelephonyProvider, opts: { minutes?: number; limit?: number; now?: Date } = {}) {
  const { sid, key, token, host } = exotelEnv();
  if (provider.isSimulation || !sid || !key || !token || !host) return { checked: 0, closed: 0, skipped: "Exotel not configured" };
  const now = opts.now ?? new Date();
  const before = new Date(now.getTime() - (opts.minutes ?? 15) * 60_000).toISOString();
  const open = (await store.list<Call>("calls", {
    eq: { provider: "exotel", direction: "inbound", ended_at: null }, lte: { started_at: before }, notNull: ["provider_call_id"],
    order: { column: "started_at" }, limit: opts.limit ?? 50,
  }));
  let closed = 0;
  for (const c of open) {
    try {
      const res = await fetch(`https://${host}/v1/Accounts/${encodeURIComponent(sid)}/Calls/${encodeURIComponent(c.provider_call_id!)}.json`, {
        headers: { authorization: `Basic ${Buffer.from(`${key}:${token}`).toString("base64")}`, accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const j = (await res.json()) as { Call?: { Status?: string; EndTime?: string | null; RecordingUrl?: string | null } };
      const status = j.Call?.Status;
      if (!status || ["queued", "ringing", "in-progress"].includes(status)) continue; // still running
      const ctx = { store, provider, now };
      await Engine.hangup(ctx, c.id);
      await saveRecording(ctx, c.id, j.Call?.RecordingUrl ?? undefined, "call");
      closed++;
    } catch (e) {
      console.error("[maintenance] could not check call", c.id, (e as Error).message);
    }
  }
  return { checked: open.length, closed };
}
