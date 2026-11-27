import { createSign } from "node:crypto";
import { z } from "zod";
import { AppError } from "../data/types";

/**
 * Google Drive storage for call recordings, through a Google service account.
 *
 * Setup (docs/recordings-google-drive.md): create a service account, download its JSON key,
 * add the service account's email as a member (Content manager) of a Shared Drive or of a
 * folder inside one, then set
 *   GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON = the key file (raw JSON or base64)
 *   GOOGLE_DRIVE_FOLDER_ID            = the folder (or Shared Drive) id from its URL
 *
 * A service account has no storage of its own, so the folder must be on a Shared Drive
 * (Google Workspace). The key is server-only: never logged or sent to the browser.
 * Plain REST calls (no SDK): token via a signed JWT, uploads via the resumable protocol.
 */
export interface DriveConfig { clientEmail: string; privateKey: string; tokenUri: string; folderId: string }

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const SCOPE = "https://www.googleapis.com/auth/drive";

/** Drive file / folder / Shared Drive ids: letters, digits, "-" and "_". */
export const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
/** Largest recording copied (Exotel call recordings are ~1 MB per minute). */
export const MAX_RECORDING_BYTES = 100 * 1024 * 1024;

const misconfigured = (msg: string) => new AppError(503, "drive_misconfigured", msg);

/** The parts of a Google service-account key file that are used. Never echoed in errors. */
const serviceAccountKey = z.object({
  type: z.literal("service_account", "is not a service-account key (\"type\" must be \"service_account\")").optional(),
  client_email: z.string().trim().max(254).regex(/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/, "has no valid client_email (…@….iam.gserviceaccount.com)"),
  private_key: z.string().max(10_000).refine((k) => k.includes("PRIVATE KEY-----"), "has no private_key"),
  token_uri: z.string().max(500).refine((u) => /^https:\/\/[^/]+\.googleapis\.com\//.test(u), "token_uri must be a https://…googleapis.com address").optional(),
});

/**
 * Accept the folder id or a pasted Drive link
 * (https://drive.google.com/drive/folders/<id>, …/drive/u/0/folders/<id>?usp=…, ?id=<id>).
 */
export function parseFolderId(raw: string): string | null {
  const s = raw.trim();
  if (DRIVE_ID_RE.test(s)) return s;
  let url: URL;
  try { url = new URL(s); } catch { return null; }
  if (url.protocol !== "https:" || url.hostname !== "drive.google.com") return null;
  const id = /\/folders\/([^/?#]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
  return id && DRIVE_ID_RE.test(id) ? id : null;
}

export function driveConfig(env: Record<string, string | undefined> = process.env): DriveConfig | null {
  const raw = env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim();
  const folderRaw = env.GOOGLE_DRIVE_FOLDER_ID?.trim();
  if (!raw && !folderRaw) return null;
  if (!raw) throw misconfigured("GOOGLE_DRIVE_FOLDER_ID is set but GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON is missing");
  if (!folderRaw) throw misconfigured("GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON is set but GOOGLE_DRIVE_FOLDER_ID is missing");
  if (raw.length > 20_000) throw misconfigured("GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON is too long to be a service-account key");
  const folderId = parseFolderId(folderRaw);
  if (!folderId) throw misconfigured("GOOGLE_DRIVE_FOLDER_ID must be a Drive folder id or a https://drive.google.com/drive/folders/… link");

  let json: unknown;
  try {
    json = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    throw misconfigured("GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON is not a valid service-account key (paste the JSON file, or its base64)");
  }
  const key = serviceAccountKey.safeParse(json);
  if (!key.success) throw misconfigured(`GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON ${key.error.issues[0]?.message ?? "is not a valid service-account key"}`);
  return {
    clientEmail: key.data.client_email,
    privateKey: key.data.private_key.replace(/\\n/g, "\n"), // keys pasted into env editors often keep literal \n
    tokenUri: key.data.token_uri || "https://oauth2.googleapis.com/token",
    folderId,
  };
}

/** Why Drive is not usable (for Settings), or null when it is configured correctly. */
export function driveProblem(): string | null {
  try { return driveConfig() ? null : "not configured"; } catch (e) { return (e as Error).message; }
}

export const driveEnabled = () => {
  try { return driveConfig() !== null; } catch { return false; }
};

/** `storage_path` value of a recording kept on Drive. Anything else is a Supabase Storage path. */
export const DRIVE_PREFIX = "gdrive:";
export const drivePath = (fileId: string) => `${DRIVE_PREFIX}${fileId}`;
/** The Drive file id of a recording, or null when it is not on Drive (or the stored id is malformed). */
export function driveFileId(storagePath: string | null): string | null {
  if (!storagePath?.startsWith(DRIVE_PREFIX)) return null;
  const id = storagePath.slice(DRIVE_PREFIX.length);
  return DRIVE_ID_RE.test(id) ? id : null;
}
export const isDrivePath = (storagePath: string | null) => !!storagePath?.startsWith(DRIVE_PREFIX);

/** Ids returned by Google are checked before they are stored or put into a URL. */
function checkedId(id: unknown, what: string): string {
  if (typeof id !== "string" || !DRIVE_ID_RE.test(id)) throw new AppError(502, "drive_error", `Google Drive returned an invalid ${what} id`);
  return id;
}

/** Folder / file names: no path separators or characters Windows sync clients reject. */
export function safeName(s: string, fallback = "Unnamed"): string {
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").trim();
  return (clean || fallback).slice(0, 120);
}

/** Drive query string literal: backslash and single quote are escaped. */
export const qLiteral = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export class DriveClient {
  private token: { value: string; exp: number } | null = null;
  private folderCache = new Map<string, string>();
  private root: { driveId: string | null } | null = null;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: DriveConfig, opts: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get rootFolderId() { return this.cfg.folderId; }

  /** Drop cached folder ids (e.g. after a failure, in case someone moved or deleted a folder in Drive). */
  forgetFolders() { this.folderCache.clear(); this.root = null; }

  private async accessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && this.token.exp - 60 > now) return this.token.value;
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({ iss: this.cfg.clientEmail, scope: SCOPE, aud: this.cfg.tokenUri, iat: now, exp: now + 3600 }));
    let sig: string;
    try {
      sig = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(this.cfg.privateKey, "base64url");
    } catch {
      throw new AppError(503, "drive_misconfigured", "The Google service-account private key could not be read");
    }
    const res = await this.fetchImpl(this.cfg.tokenUri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${sig}` }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
    if (!res.ok || !j.access_token) {
      throw new AppError(502, "drive_auth_failed", `Google sign-in failed: ${j.error_description ?? j.error ?? `HTTP ${res.status}`}`);
    }
    this.token = { value: j.access_token, exp: now + (j.expires_in ?? 3600) };
    return j.access_token;
  }

  private async call(url: string, init: RequestInit = {}, what = "Google Drive request"): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${await this.accessToken()}`);
    const res = await this.fetchImpl(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(30_000) });
    if (!res.ok && res.status !== 206) {
      const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new AppError(502, "drive_error", `${what} failed: ${j?.error?.message ?? `HTTP ${res.status}`}`);
    }
    return res;
  }

  /** The configured folder: name, and whether it is on a Shared Drive and writable. */
  async checkRoot() {
    const res = await this.call(`${DRIVE}/files/${encodeURIComponent(this.cfg.folderId)}?supportsAllDrives=true&fields=id,name,mimeType,driveId,capabilities(canAddChildren)`, {}, "Opening the recordings folder");
    const f = (await res.json()) as { id: string; name: string; mimeType: string; driveId?: string; capabilities?: { canAddChildren?: boolean } };
    this.root = { driveId: f.driveId ?? null };
    return { name: f.name, isFolder: f.mimeType === FOLDER_MIME, sharedDrive: !!f.driveId, canWrite: f.capabilities?.canAddChildren !== false };
  }

  /** Children of `parent` with this exact name, oldest first (so racing runs agree on one). */
  private async findChildren(parent: string, name: string, folder: boolean) {
    if (!this.root) await this.checkRoot();
    const q = [`${qLiteral(parent)} in parents`, `name = ${qLiteral(name)}`, "trashed = false",
      folder ? `mimeType = '${FOLDER_MIME}'` : `mimeType != '${FOLDER_MIME}'`].join(" and ");
    const params = new URLSearchParams({
      q, fields: "files(id,name,createdTime)", orderBy: "createdTime", pageSize: "10",
      supportsAllDrives: "true", includeItemsFromAllDrives: "true",
      ...(this.root!.driveId ? { corpora: "drive", driveId: this.root!.driveId } : {}),
    });
    const res = await this.call(`${DRIVE}/files?${params}`, {}, "Looking up a Drive folder");
    const files = ((await res.json()) as { files?: { id?: unknown }[] }).files ?? [];
    return files.map((f) => ({ id: checkedId(f.id, folder ? "folder" : "file") }));
  }

  /** Find or create `parent/name`. A parallel run may create the same folder: both re-read and use the oldest. */
  async folder(parent: string, rawName: string): Promise<string> {
    const name = safeName(rawName);
    checkedId(parent, "folder");
    const key = `${parent}/${name}`;
    const cached = this.folderCache.get(key);
    if (cached) return cached;
    let [found] = await this.findChildren(parent, name, true);
    if (!found) {
      const created = await this.call(`${DRIVE}/files?supportsAllDrives=true&fields=id`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] }),
      }, `Creating the Drive folder "${name}"`);
      const createdId = checkedId(((await created.json()) as { id?: unknown }).id, "folder");
      // Drive search is eventually consistent: a folder created a moment ago may not be listed yet.
      // Prefer the oldest listed one (a racing run may have made it first), else use the one just created.
      [found] = await this.findChildren(parent, name, true);
      if (!found) found = { id: createdId };
    }
    this.folderCache.set(key, found.id);
    return found.id;
  }

  /** Folder chain from the configured root, e.g. ["Client", "Agent", "2026-11-23"]. */
  async folderPath(parts: string[]): Promise<string> {
    let id = this.cfg.folderId;
    for (const p of parts) id = await this.folder(id, p);
    return id;
  }

  async findFile(parent: string, name: string): Promise<string | null> {
    checkedId(parent, "folder");
    return (await this.findChildren(parent, safeName(name), false))[0]?.id ?? null;
  }

  /** Resumable upload (works for any size; simple multipart is limited to 5 MB). */
  async upload(parent: string, rawName: string, contentType: string, data: Buffer): Promise<string> {
    const name = safeName(rawName);
    checkedId(parent, "folder");
    if (!/^[a-z]+\/[a-z0-9.+-]+$/i.test(contentType)) throw new AppError(400, "bad_request", "Invalid recording content type");
    if (!data.length) throw new AppError(400, "bad_request", "Refusing to upload an empty recording");
    if (data.length > MAX_RECORDING_BYTES) throw new AppError(413, "too_large", "The recording is larger than 100 MB");
    const start = await this.call(`${UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=id`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8", "x-upload-content-type": contentType, "x-upload-content-length": String(data.length) },
      body: JSON.stringify({ name, parents: [parent] }),
    }, "Starting the Drive upload");
    const session = start.headers.get("location");
    // the access token is sent to this address, so it must be Google's upload server
    if (!session || !/^https:\/\/(www\.)?googleapis\.com\/upload\//.test(session)) {
      throw new AppError(502, "drive_error", "Google Drive did not return a valid upload address");
    }
    const res = await this.call(session, {
      method: "PUT", headers: { "content-type": contentType }, body: new Uint8Array(data), signal: AbortSignal.timeout(120_000),
    }, "Uploading the recording to Drive");
    return checkedId(((await res.json()) as { id?: unknown }).id, "file");
  }

  /** Stream a file (for playback). Passes a Range header through for seeking. */
  async download(fileId: string, range?: string | null): Promise<Response> {
    checkedId(fileId, "file");
    if (range && !/^bytes=\d*-\d*$/.test(range)) range = null; // only simple byte ranges are passed on
    return this.call(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: range ? { range } : {}, signal: AbortSignal.timeout(20_000) }, "Opening the recording on Drive");
  }
}

let shared: DriveClient | null = null;
/** Server-wide client (keeps the access token between requests). Null when Drive is not configured. */
export function getDrive(): DriveClient | null {
  const cfg = driveConfig();
  if (!cfg) return null;
  if (!shared || shared.rootFolderId !== cfg.folderId) shared = new DriveClient(cfg);
  return shared;
}
