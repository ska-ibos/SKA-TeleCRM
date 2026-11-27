import type { Store } from "../data/types";
import type { Call, Client, TeamMember } from "@/types";
import type { Recording } from "./call.service";
import * as Engine from "../routing/routing.engine";
import type { TelephonyProvider } from "../telephony/provider.interface";
import { saveRecording } from "../telephony/exotel.flow";
import { loadRoutingConfig } from "../routing/department.service";
import { type DriveClient, MAX_RECORDING_BYTES, drivePath, getDrive, safeName } from "../storage/google-drive";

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
export async function archiveRecordings(store: Store, opts: { limit?: number; drive?: DriveClient | null; fetchImpl?: typeof fetch } = {}) {
  const drive = opts.drive === undefined ? getDrive() : opts.drive;
  if (!drive) return { archived: 0, failed: 0, skipped: "Google Drive not configured" };
  const get = opts.fetchImpl ?? fetch;
  const pending = await store.list<Recording>("recordings", { eq: { storage_path: null }, notNull: ["provider_url"], order: { column: "created_at" }, limit: opts.limit ?? 25 });
  if (!pending.length) return { archived: 0, failed: 0, pending: 0 };
  const { office_hours } = await loadRoutingConfig(store);
  let archived = 0, failed = 0;
  const errors: string[] = [];
  for (const r of pending) {
    try {
      const call = await store.get<Call>("calls", r.call_id);
      if (!call) throw new Error("call not found");
      const agentId = call.direction === "outbound" ? call.initiated_by ?? call.answered_agent_id : call.answered_agent_id;
      const [client, agent] = await Promise.all([
        call.client_id ? store.get<Client>("clients", call.client_id) : null,
        agentId ? store.get<TeamMember>("team_members", agentId) : null,
      ]);

      const headers: Record<string, string> = {};
      const auth = exotelAuthHeader(r.provider_url!);
      if (auth) headers.authorization = auth;
      if (!/^https:\/\//.test(r.provider_url!)) throw new Error("recording link is not https");
      const res = await get(r.provider_url!, { headers, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`Exotel answered HTTP ${res.status}`);
      const type = recordingType(res.headers.get("content-type"));
      if (!type) throw new Error(`Exotel did not return audio (content type "${res.headers.get("content-type")?.slice(0, 60)}")`);
      if (Number(res.headers.get("content-length") ?? 0) > MAX_RECORDING_BYTES) throw new Error("recording is larger than 100 MB");
      const ext = type.includes("wav") ? "wav" : "mp3";
      const data = Buffer.from(await res.arrayBuffer());
      if (!data.length) throw new Error("Exotel returned an empty file");
      if (data.length > MAX_RECORDING_BYTES) throw new Error("recording is larger than 100 MB");

      const place = drivePlacement(r, call, client?.name ?? null, agent?.full_name ?? null, office_hours.timezone, ext);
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
