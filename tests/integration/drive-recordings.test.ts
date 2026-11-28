import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DriveClient, driveConfig, driveFileId, qLiteral, safeName, type DriveConfig } from "@/lib/storage/google-drive";
import { archiveRecordings, drivePlacement, localStamp, recordingType } from "@/lib/services/recording.service";
import type { Recording } from "@/lib/services/call.service";
import type { Call } from "@/types";
import { setup } from "../helpers";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const CFG: DriveConfig = { clientEmail: "telecrm@proj.iam.gserviceaccount.com", privateKey, tokenUri: "https://oauth2.googleapis.com/token", folderId: "ROOTFOLDER01" };
const FOLDER = "application/vnd.google-apps.folder";

/** In-memory Google Drive + Exotel recording host, answering the REST calls DriveClient makes. */
function fakeServices(opts: { exotelStatus?: number; laggyListing?: boolean } = {}) {
  type Item = { id: string; name: string; parent: string; mime: string; createdTime: string; size?: number };
  const items: Item[] = [];
  let n = 0;
  const log: string[] = [];
  const unq = (s: string) => s.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  const json = (b: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(b), { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const pendingUploads = new Map<string, { name: string; parent: string; mime: string }>();

  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    log.push(`${method} ${url.pathname}`);
    if (url.hostname === "recordings.exotel.com") {
      if (opts.exotelStatus) return new Response("", { status: opts.exotelStatus });
      return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "audio/mpeg" } });
    }
    if (url.href === CFG.tokenUri) {
      const body = new URLSearchParams(String(init.body));
      expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
      expect(body.get("assertion")!.split(".")).toHaveLength(3);
      return json({ access_token: "AT", expires_in: 3600 });
    }
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer AT");
    if (url.pathname === "/drive/v3/files/ROOTFOLDER01") return json({ id: "ROOTFOLDER01", name: "TeleCRM recordings", mimeType: FOLDER, driveId: "SHAREDDRIVE1", capabilities: { canAddChildren: true } });
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q")!;
      const m = /^'((?:\\.|[^'])*)' in parents and name = '((?:\\.|[^'])*)' and trashed = false and mimeType (=|!=) '([^']+)'$/.exec(q)!;
      expect(url.searchParams.get("driveId")).toBe("SHAREDDRIVE1");
      const [parent, name, op] = [unq(m[1]), unq(m[2]), m[3]];
      // laggyListing: like real Drive search right after a create, folders don't show up yet
      const files = items.filter((i) => !(opts.laggyListing && i.mime === FOLDER) && i.parent === parent && i.name === name && (op === "=" ? i.mime === FOLDER : i.mime !== FOLDER))
        .sort((a, b) => a.createdTime.localeCompare(b.createdTime));
      return json({ files });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      const b = JSON.parse(String(init.body)) as { name: string; mimeType: string; parents: string[] };
      const id = `file_${String(++n).padStart(6, "0")}`;
      items.push({ id, name: b.name, parent: b.parents[0], mime: b.mimeType, createdTime: String(n).padStart(6, "0") });
      return json({ id });
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      expect(url.searchParams.get("uploadType")).toBe("resumable");
      const b = JSON.parse(String(init.body)) as { name: string; parents: string[] };
      const sid = `U${++n}`;
      pendingUploads.set(sid, { name: b.name, parent: b.parents[0], mime: new Headers(init.headers).get("x-upload-content-type")! });
      return new Response(null, { status: 200, headers: { location: `https://www.googleapis.com/upload/session/${sid}` } });
    }
    if (url.pathname.startsWith("/upload/session/") && method === "PUT") {
      const up = pendingUploads.get(url.pathname.split("/").pop()!)!;
      const id = `file_${String(++n).padStart(6, "0")}`;
      items.push({ id, ...up, createdTime: String(n).padStart(6, "0"), size: (init.body as Uint8Array).length });
      return json({ id });
    }
    return json({ error: { message: `unexpected ${method} ${url.href}` } }, { status: 500 });
  }) as typeof fetch;

  /** "Client/Agent/date/file" paths of every uploaded file. */
  const paths = () => items.filter((i) => i.mime !== FOLDER).map((f) => {
    const parts = [f.name];
    let p = f.parent;
    while (p !== "ROOTFOLDER01") { const dir = items.find((i) => i.id === p)!; parts.unshift(dir.name); p = dir.parent; }
    return parts.join("/");
  });
  return { fetchImpl, items, paths, log };
}

async function callWithRecording(kind: "call" | "voicemail" = "call", over: Partial<Call> = {}) {
  const s = await setup();
  const hiren = s.member("Hiren");
  const call = await s.store.insert<Call>("calls", {
    direction: "inbound", client_id: s.client.id, from_number: s.phone, to_number: "+919513886363", status: "completed",
    answered_agent_id: hiren.id, routed_agent_id: hiren.id, is_simulated: false, provider: "exotel",
    started_at: "2026-11-23T08:35:00Z", answered_at: "2026-11-23T08:35:20Z", ended_at: "2026-11-23T08:40:00Z", ...over,
  });
  const rec = await s.store.insert<Recording>("recordings", { call_id: call.id, provider_url: "https://recordings.exotel.com/sid/abc.mp3", kind });
  return { ...s, call, rec, hiren };
}

describe("Google Drive configuration", () => {
  it("reads a raw or base64 service-account key, and is off without one", () => {
    expect(driveConfig({})).toBeNull();
    const key = JSON.stringify({ client_email: CFG.clientEmail, private_key: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n" });
    const raw = driveConfig({ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: key, GOOGLE_DRIVE_FOLDER_ID: "FOLDERID123" })!;
    expect(raw).toMatchObject({ clientEmail: CFG.clientEmail, folderId: "FOLDERID123", tokenUri: CFG.tokenUri });
    expect(raw.privateKey).toContain("\nabc\n");
    const b64 = driveConfig({ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: Buffer.from(key).toString("base64"), GOOGLE_DRIVE_FOLDER_ID: "FOLDERID123" })!;
    expect(b64.clientEmail).toBe(CFG.clientEmail);
    expect(() => driveConfig({ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: "{oops", GOOGLE_DRIVE_FOLDER_ID: "FOLDERID123" })).toThrow(/not a valid/);
  });

  it("makes names safe for Drive and Windows sync, and escapes query literals", () => {
    expect(safeName('A/B: "Pvt" Ltd.')).toBe("A B Pvt Ltd");
    expect(safeName("   ")).toBe("Unnamed");
    expect(qLiteral("O'Brien \\ Co")).toBe("'O\\'Brien \\\\ Co'");
    expect(driveFileId("gdrive:abcdefghij12")).toBe("abcdefghij12");
    expect(driveFileId("tenant/call/rec.mp3")).toBeNull();
    expect(driveFileId("gdrive:../../etc")).toBeNull();
    expect(driveFileId("gdrive:short")).toBeNull();
  });
});

describe("Google Drive configuration: invalid values", () => {
  const key = (over: Record<string, unknown> = {}) => JSON.stringify({ type: "service_account", client_email: CFG.clientEmail, private_key: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n", ...over });
  const env = (k: string, folder = "FOLDERID123") => ({ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: k, GOOGLE_DRIVE_FOLDER_ID: folder });

  it("accepts a pasted Drive folder link", () => {
    expect(driveConfig(env(key(), "https://drive.google.com/drive/u/0/folders/1AbC_dEf-GhIjKlMn?usp=sharing"))!.folderId).toBe("1AbC_dEf-GhIjKlMn");
    expect(driveConfig(env(key(), "https://drive.google.com/open?id=1AbC_dEf-GhIjKlMn"))!.folderId).toBe("1AbC_dEf-GhIjKlMn");
  });

  it("names the variable that is wrong, without echoing secrets", () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ GOOGLE_DRIVE_FOLDER_ID: "FOLDERID123" }, /SERVICE_ACCOUNT_JSON is missing/],
      [{ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: key() }, /FOLDER_ID is missing/],
      [env(key(), "not a folder!"), /FOLDER_ID must be/],
      [env(key(), "https://evil.example.com/drive/folders/1AbC_dEf-GhIjKlMn"), /FOLDER_ID must be/],
      [env(key({ type: "authorized_user" })), /not a service-account key/],
      [env(key({ client_email: "someone@gmail.com" })), /client_email/],
      [env(key({ private_key: "secret-but-not-a-key" })), /no private_key/],
      [env(key({ token_uri: "https://attacker.example.com/token" })), /token_uri/],
      [env("x".repeat(20_001)), /too long/],
    ];
    for (const [e, msg] of cases) {
      const err = (() => { try { driveConfig(e); return null; } catch (x) { return x as Error; } })();
      expect(err?.message, JSON.stringify(Object.keys(e))).toMatch(msg);
      expect(err!.message).not.toContain("secret-but-not-a-key");
    }
  });

  it("refuses ids Google never returns, bad upload addresses and oversized files", async () => {
    const bad = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === CFG.tokenUri) return Response.json({ access_token: "AT" });
      if (url.includes("/files/ROOTFOLDER01")) return Response.json({ id: "ROOTFOLDER01", name: "R", mimeType: FOLDER, driveId: "SHAREDDRIVE1" });
      if (url.includes("/upload/")) return new Response(null, { headers: { location: "https://attacker.example.com/upload/x" } });
      return Response.json({ files: [{ id: "../../x" }] });
    }) as typeof fetch;
    const drive = new DriveClient(CFG, { fetchImpl: bad });
    await expect(drive.folder("ROOTFOLDER01", "A")).rejects.toThrow(/invalid folder id/);
    await expect(drive.upload("ROOTFOLDER01", "a.mp3", "audio/mpeg", Buffer.from([1]))).rejects.toThrow(/valid upload address/);
    await expect(drive.upload("ROOTFOLDER01", "a.mp3", "audio/mpeg", Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(drive.upload("ROOTFOLDER01", "a.mp3", "text/html; x", Buffer.from([1]))).rejects.toThrow(/content type/);
    await expect(drive.upload("bad", "a.mp3", "audio/mpeg", Buffer.from([1]))).rejects.toThrow(/invalid folder id/);
    await expect(drive.download("../x")).rejects.toThrow(/invalid file id/);
  });

  it("only treats audio (or generic binary) from Exotel as a recording", () => {
    expect(recordingType("audio/mpeg")).toBe("audio/mpeg");
    expect(recordingType("audio/wav; charset=binary")).toBe("audio/wav");
    expect(recordingType("application/octet-stream")).toBe("audio/mpeg");
    expect(recordingType(null)).toBe("audio/mpeg");
    expect(recordingType("text/html; charset=utf-8")).toBeNull();
    expect(recordingType("application/json")).toBeNull();
  });
});

describe("Recording placement: client -> agent -> date", () => {
  const call = { direction: "inbound", from_number: "+919800000001", to_number: "+919513886363", started_at: "2026-11-23T18:45:00Z" } as Call;
  it("uses the office time zone for the date folder", () => {
    expect(localStamp("2026-11-23T18:45:00Z", "Asia/Kolkata")).toEqual({ date: "2026-11-24", time: "00-15" });
  });
  it("names client, agent and date folders", () => {
    const p = drivePlacement({ id: "1234567890", kind: "call" }, call, "Rahul Client", "Hiren", "Asia/Kolkata", "mp3");
    expect(p.folders).toEqual(["Rahul Client", "Hiren", "2026-11-24"]);
    expect(p.file).toBe("2026-11-24 00-15 inbound +919800000001 12345678.mp3");
  });
  it("files unknown callers by number, and voicemails / unanswered calls under their own folder", () => {
    expect(drivePlacement({ id: "r", kind: "voicemail" }, call, null, null, "Asia/Kolkata", "mp3").folders)
      .toEqual(["Unknown caller +919800000001", "Voicemail", "2026-11-24"]);
    expect(drivePlacement({ id: "r", kind: "call" }, call, "C", null, "Asia/Kolkata", "mp3").folders[1]).toBe("No agent");
  });
});

describe("archiveRecordings to Google Drive", () => {
  it("uploads into client/agent/date folders and saves the Drive id", async () => {
    const { store, rec } = await callWithRecording();
    const svc = fakeServices();
    const out = await archiveRecordings(store, { drive: new DriveClient(CFG, { fetchImpl: svc.fetchImpl }), fetchImpl: svc.fetchImpl });
    expect(out).toMatchObject({ archived: 1, failed: 0 });
    expect(svc.paths()).toEqual([`Rahul Client/Hiren/2026-11-23/2026-11-23 14-05 inbound +919800000001 ${rec.id.slice(0, 8)}.mp3`]);
    const saved = await store.get<Recording>("recordings", rec.id);
    expect(saved!.storage_path).toMatch(/^gdrive:file_\d{6}$/);
    // nothing left to do on the next run
    expect(await archiveRecordings(store, { drive: new DriveClient(CFG, { fetchImpl: svc.fetchImpl }), fetchImpl: svc.fetchImpl })).toMatchObject({ archived: 0, pending: 0 });
  });

  it("reuses existing folders, and a retry finds its own earlier upload instead of copying twice", async () => {
    const { store, rec, call, hiren } = await callWithRecording();
    const svc = fakeServices();
    const drive = new DriveClient(CFG, { fetchImpl: svc.fetchImpl });
    await archiveRecordings(store, { drive, fetchImpl: svc.fetchImpl });
    // simulate a crash after upload: the id was never saved
    await store.update("recordings", rec.id, { storage_path: null });
    const second = await store.insert<Recording>("recordings", { call_id: call.id, provider_url: "https://recordings.exotel.com/sid/vm.mp3", kind: "call" });
    const out = await archiveRecordings(store, { drive: new DriveClient(CFG, { fetchImpl: svc.fetchImpl }), fetchImpl: svc.fetchImpl });
    expect(out).toMatchObject({ archived: 2, failed: 0 });
    expect(svc.paths()).toHaveLength(2); // the first file was not uploaded again
    expect(svc.items.filter((i) => i.name === "Hiren")).toHaveLength(1);
    expect(svc.paths().every((p) => p.startsWith(`Rahul Client/${hiren.full_name}/2026-11-23/`))).toBe(true);
    expect((await store.get<Recording>("recordings", second.id))!.storage_path).toMatch(/^gdrive:/);
  });

  it("puts outbound calls under the agent who placed them, voicemails under Voicemail", async () => {
    const { store, member, client } = await callWithRecording("voicemail", { answered_agent_id: null });
    const sneha = member("Sneha");
    const out = await store.insert<Call>("calls", {
      direction: "outbound", client_id: client.id, from_number: "+919513886363", to_number: "+919800000001", status: "completed",
      initiated_by: sneha.id, is_simulated: false, provider: "exotel", started_at: "2026-11-23T10:00:00Z",
    });
    await store.insert("recordings", { call_id: out.id, provider_url: "https://recordings.exotel.com/sid/out.mp3", kind: "call" });
    const svc = fakeServices();
    await archiveRecordings(store, { drive: new DriveClient(CFG, { fetchImpl: svc.fetchImpl }), fetchImpl: svc.fetchImpl });
    const dirs = svc.paths().map((p) => p.split("/").slice(0, 2).join("/")).sort();
    expect(dirs).toEqual(["Rahul Client/Sneha", "Rahul Client/Voicemail"]);
  });

  it("leaves a recording for the next run when Exotel has not finished it, and skips when Drive is off", async () => {
    const { store, rec } = await callWithRecording();
    const svc = fakeServices({ exotelStatus: 404 });
    const out = await archiveRecordings(store, { drive: new DriveClient(CFG, { fetchImpl: svc.fetchImpl }), fetchImpl: svc.fetchImpl });
    expect(out).toMatchObject({ archived: 0, failed: 1 });
    expect((await store.get<Recording>("recordings", rec.id))!.storage_path ?? null).toBeNull();
    expect(svc.paths()).toEqual([]);
    expect(await archiveRecordings(store, { drive: null })).toMatchObject({ skipped: "Google Drive not configured" });
  });

  it("signs in once per token and checks the folder is on a Shared Drive", async () => {
    const svc = fakeServices();
    const drive = new DriveClient(CFG, { fetchImpl: svc.fetchImpl });
    expect(await drive.checkRoot()).toEqual({ name: "TeleCRM recordings", isFolder: true, sharedDrive: true, canWrite: true });
    await drive.folderPath(["A", "B"]);
    expect(svc.log.filter((l) => l.endsWith("/token"))).toHaveLength(1);
  });

  it("uses a just-created folder even when Drive search doesn't list it yet", async () => {
    const svc = fakeServices({ laggyListing: true });
    const drive = new DriveClient(CFG, { fetchImpl: svc.fetchImpl });
    await drive.checkRoot();
    const id = await drive.folderPath(["Unknown caller +918849474740", "No agent", "2026-11-25"]);
    expect(id).toMatch(/^file_\d{6}$/);
    expect(svc.log.filter((l) => l === "POST /drive/v3/files")).toHaveLength(3); // one create per level, no error
  });

  it("rejects a malformed id in Drive's create-folder reply", async () => {
    const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      if (url === CFG.tokenUri) return Response.json({ access_token: "AT", expires_in: 3600 });
      if (url.includes("/files/ROOTFOLDER01")) return Response.json({ id: "ROOTFOLDER01", name: "R", mimeType: FOLDER, driveId: "SHAREDDRIVE1" });
      if ((init.method ?? "GET") === "POST") return Response.json({ id: "../evil" });
      return Response.json({ files: [] });
    }) as typeof fetch;
    const drive = new DriveClient(CFG, { fetchImpl });
    await drive.checkRoot();
    await expect(drive.folder("ROOTFOLDER01", "A")).rejects.toThrow(/invalid folder id/);
  });
});

describe("folders deleted in Drive (2026-11-27)", () => {
  it("are created again for the next recording, even by a server that remembered them", async () => {
    const { store, call, hiren } = await callWithRecording();
    const svc = fakeServices();
    const drive = new DriveClient(CFG, { fetchImpl: svc.fetchImpl }); // the same long-lived client, as on the server
    expect(await archiveRecordings(store, { drive, fetchImpl: svc.fetchImpl })).toMatchObject({ archived: 1 });

    // someone deletes the client's folder (and everything in it) in Drive
    const clientFolder = svc.items.find((i) => i.name === "Rahul Client")!;
    const gone = new Set([clientFolder.id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const i of svc.items) if (!gone.has(i.id) && gone.has(i.parent)) { gone.add(i.id); changed = true; }
    }
    for (let i = svc.items.length - 1; i >= 0; i--) if (gone.has(svc.items[i].id)) svc.items.splice(i, 1);
    expect(svc.paths()).toEqual([]);

    await store.insert<Recording>("recordings", { call_id: call.id, provider_url: "https://recordings.exotel.com/sid/next.mp3", kind: "call" });
    expect(await archiveRecordings(store, { drive, fetchImpl: svc.fetchImpl })).toMatchObject({ archived: 1, failed: 0 });
    const paths = svc.paths();
    expect(paths).toHaveLength(1);
    expect(paths[0].startsWith(`Rahul Client/${hiren.full_name}/2026-11-23/`)).toBe(true);
  });
});
