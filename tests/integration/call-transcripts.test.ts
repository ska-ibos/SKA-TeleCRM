import { describe, expect, it } from "vitest";
import { MAX_TRANSCRIBE_BYTES, formatSegments, transcribe, transcriptConfig, transcriptProblem, type TranscriptConfig } from "@/lib/transcription/groq";
import { MAX_TRANSCRIPT_ATTEMPTS, transcribeRecording, transcribeRecordings, transcriptFile } from "@/lib/services/recording.service";
import { getCallDetail, type Recording } from "@/lib/services/call.service";
import { transcribeSchema } from "@/lib/validations";
import type { DriveClient } from "@/lib/storage/google-drive";
import type { Call } from "@/types";
import { setup } from "../helpers";

/** Call transcripts with Groq Whisper (2026-11-27). Groq, Exotel and Drive are faked; no network. */
const KEY = "gsk_test0123456789abcdefghijklmnop";
const CFG: TranscriptConfig = { provider: "groq", apiKey: KEY, mode: "both", model: "whisper-large-v3" };

/** Fake Groq + Exotel. `lang` = what Whisper "detects"; `fail` = HTTP status for every Groq call. */
function fakeNet(opts: { lang?: string; fail?: number; exotel?: number } = {}) {
  const groq: { kind: string; model: string; auth: string | null; file: string }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "recordings.exotel.com") {
      if (opts.exotel) return new Response("", { status: opts.exotel });
      return new Response(new Uint8Array([7, 7, 7]), { headers: { "content-type": "audio/mpeg" } });
    }
    if (url.hostname === "api.groq.com") {
      const form = init.body as FormData;
      const kind = url.pathname.split("/").pop()!;
      groq.push({ kind, model: String(form.get("model")), auth: new Headers(init.headers).get("authorization"), file: (form.get("file") as File).name });
      if (opts.fail) return new Response(JSON.stringify({ error: { message: `secret echo ${KEY}` } }), { status: opts.fail });
      const english = kind === "translations";
      return new Response(JSON.stringify({
        language: english ? "english" : opts.lang ?? "hindi",
        text: english ? "Hello, I need help with GST." : "Namaste, mujhe GST mein madad chahiye.",
        segments: english
          ? [{ start: 0, text: " Hello," }, { start: 65.4, text: " I need help with GST." }]
          : [{ start: 0, text: " Namaste," }, { start: 65.4, text: " mujhe GST mein madad chahiye." }],
      }), { headers: { "content-type": "application/json" } });
    }
    throw new Error(`unexpected ${url.href}`);
  }) as typeof fetch;
  return { fetchImpl, groq };
}

/** Minimal Drive: one folder tree in memory. */
function fakeDrive(audio?: Buffer) {
  const files: { id: string; folder: string; name: string; type: string; body: Buffer }[] = [];
  const drive = {
    forgetFolders() {},
    async folderPath(parts: string[]) { return parts.join("/"); },
    async findFile(folder: string, name: string) { return files.find((f) => f.folder === folder && f.name === name)?.id ?? null; },
    async upload(folder: string, name: string, type: string, body: Buffer) { const id = `file_${files.length + 1}aaaaaaaa`; files.push({ id, folder, name, type, body }); return id; },
    async download() { return new Response(new Uint8Array(audio ?? Buffer.from([1, 2, 3])), { headers: { "content-type": "audio/mpeg" } }); },
  } as unknown as DriveClient;
  return { drive, files };
}

async function withRecording(over: Partial<Recording> = {}) {
  const s = await setup();
  const hiren = s.member("Hiren");
  const call = await s.store.insert<Call>("calls", {
    direction: "inbound", client_id: s.client.id, from_number: s.phone, to_number: "+919513886363", status: "completed",
    answered_agent_id: hiren.id, routed_agent_id: hiren.id, is_simulated: false, provider: "exotel",
    started_at: "2026-11-23T08:35:00Z", answered_at: "2026-11-23T08:35:20Z", ended_at: "2026-11-23T08:40:00Z",
  });
  const rec = await s.store.insert<Recording>("recordings", { call_id: call.id, provider_url: "https://recordings.exotel.com/sid/abc.mp3", kind: "call", ...over });
  const get = async () => (await s.store.get<Recording>("recordings", rec.id))!;
  return { ...s, call, rec, get };
}

describe("Groq settings", () => {
  it("is off without a key, defaults to 'both', and names the bad variable", () => {
    expect(transcriptConfig({})).toBeNull();
    expect(transcriptProblem({})).toBe("not configured");
    expect(transcriptConfig({ GROQ_API_KEY: KEY })).toMatchObject({ mode: "both", model: "whisper-large-v3" });
    expect(transcriptConfig({ GROQ_API_KEY: KEY, TRANSCRIPT_LANGUAGE: "English" })?.mode).toBe("english");
    expect(transcriptConfig({ GROQ_API_KEY: KEY, TRANSCRIPT_LANGUAGE: "french" })).toBeNull();
    expect(transcriptProblem({ GROQ_API_KEY: KEY, TRANSCRIPT_LANGUAGE: "french" })).toMatch(/^TRANSCRIPT_LANGUAGE must be one of/);
    expect(transcriptProblem({ GROQ_API_KEY: `"${KEY}"` })).toMatch(/GROQ_API_KEY does not look like/);
    expect(transcriptProblem({ GROQ_API_KEY: `"${KEY}"` })).not.toContain(KEY);
  });

  it("formats segments with [mm:ss] times", () => {
    expect(formatSegments({ segments: [{ start: 0, text: " Hi" }, { start: 125.9, text: "Bye " }, { start: 130, text: "  " }] })).toBe("[00:00] Hi\n[02:05] Bye");
    expect(formatSegments({ text: " plain " })).toBe("plain");
    expect(formatSegments({ text: "" })).toBeNull();
  });
});

describe("transcribe (Groq Whisper)", () => {
  const audio = Buffer.from([1, 2, 3]);
  it("'both': as spoken + English translation, with the key only in the Authorization header", async () => {
    const net = fakeNet();
    const r = await transcribe(audio, "audio/mpeg", "rec.mp3", CFG, net.fetchImpl);
    expect(r).toEqual({ text: "[00:00] Namaste,\n[01:05] mujhe GST mein madad chahiye.", textEn: "[00:00] Hello,\n[01:05] I need help with GST.", language: "hindi" });
    expect(net.groq.map((g) => g.kind)).toEqual(["transcriptions", "translations"]);
    expect(net.groq.every((g) => g.auth === `Bearer ${KEY}` && g.model === "whisper-large-v3" && g.file === "rec.mp3")).toBe(true);
  });
  it("skips the translation when the call was in English; 'english' and 'original' make one request", async () => {
    let net = fakeNet({ lang: "english" });
    expect((await transcribe(audio, "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).textEn).toBeNull();
    expect(net.groq).toHaveLength(1);
    net = fakeNet();
    const en = await transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, mode: "english" }, net.fetchImpl);
    expect(en).toMatchObject({ text: null, textEn: expect.stringContaining("I need help") });
    expect(net.groq.map((g) => g.kind)).toEqual(["translations"]);
    net = fakeNet();
    expect((await transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, mode: "original" }, net.fetchImpl)).textEn).toBeNull();
    expect(net.groq).toHaveLength(1);
  });
  it("explains Groq errors without echoing the key, and refuses files over 25 MB or empty", async () => {
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeNet({ fail: 401 }).fetchImpl)).rejects.toThrow(/Groq rejected GROQ_API_KEY/);
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeNet({ fail: 429 }).fetchImpl)).rejects.toThrow(/free-plan limit/);
    const e = await transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeNet({ fail: 400 }).fetchImpl).catch((x: Error) => x);
    expect((e as Error).message).not.toContain(KEY);
    const net = fakeNet();
    await expect(transcribe(Buffer.alloc(MAX_TRANSCRIBE_BYTES + 1), "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/25 MB/);
    await expect(transcribe(Buffer.alloc(0), "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/empty/);
    expect(net.groq).toHaveLength(0);
  });
});

describe("transcribing a recording", () => {
  it("transcribes the Exotel file and saves both texts on the recording", async () => {
    const t = await withRecording();
    const net = fakeNet();
    expect(await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: net.fetchImpl })).toEqual({ status: "done" });
    expect(await t.get()).toMatchObject({
      transcript_status: "done", transcript_language: "hindi", transcript_error: null,
      transcript: expect.stringContaining("Namaste"), transcript_en: expect.stringContaining("Hello"),
    });
    // done is done: no second Groq call
    await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: net.fetchImpl });
    expect(net.groq).toHaveLength(2);
  });

  it("uses the Drive copy and saves a .txt next to the recording on Drive", async () => {
    const t = await withRecording({ storage_path: "gdrive:file_rec1aaaaaaaa", provider_url: null });
    const net = fakeNet();
    const d = fakeDrive();
    await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: d.drive, fetchImpl: net.fetchImpl });
    expect(d.files).toHaveLength(1);
    const f = d.files[0];
    expect(f.folder).toBe("Rahul Client/Hiren/2026-11-23");
    expect(f.name).toMatch(/^2026-11-23 14-05 inbound \+919800000001 [0-9a-f]{8}\.txt$/);
    expect(f.type).toBe("text/plain");
    const body = f.body.toString("utf8");
    expect(body).toMatch(/Client: Rahul Client[\s\S]*Agent: Hiren[\s\S]*--- As spoken ---\n\[00:00\] Namaste,[\s\S]*--- English ---\n\[00:00\] Hello,/);
    expect((await t.get()).transcript_drive_path).toBe(`gdrive:${f.id}`);
  });

  it("a second request while one is running does not call Groq again", async () => {
    const t = await withRecording();
    await t.store.update("recordings", t.rec.id, { transcript_status: "working", transcript_updated_at: new Date().toISOString() });
    const net = fakeNet();
    expect(await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: net.fetchImpl })).toEqual({ status: "working" });
    expect(net.groq).toHaveLength(0);
    // a claim left behind by a crash (over 10 minutes old) is taken over
    await t.store.update("recordings", t.rec.id, { transcript_updated_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    expect((await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: net.fetchImpl })).status).toBe("done");
  });

  it("a failure is kept with its reason and retried by the batch job with growing waits, at most 8 times; 'Try again' always works", async () => {
    const t = await withRecording();
    const notReady = fakeNet({ exotel: 404 });
    let now = new Date();
    const r = await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: notReady.fetchImpl, now });
    expect(r).toMatchObject({ status: "failed", reason: expect.stringMatching(/HTTP 404.*not be ready/) });
    expect(await t.get()).toMatchObject({ transcript_status: "failed", transcript_attempts: 1 });

    // 2026-12-01: not retried straight away (a free-tier limit needs time), only after a wait
    expect(await transcribeRecordings(t.store, { cfg: CFG, drive: null, fetchImpl: notReady.fetchImpl, now: new Date(now.getTime() + 60_000) })).toMatchObject({ checked: 0 });
    for (let i = 1; i < MAX_TRANSCRIPT_ATTEMPTS; i++) {
      now = new Date(now.getTime() + 25 * 3600_000); // a day later: always due
      await transcribeRecordings(t.store, { cfg: CFG, drive: null, fetchImpl: notReady.fetchImpl, now });
    }
    expect((await t.get()).transcript_attempts).toBe(MAX_TRANSCRIPT_ATTEMPTS);
    expect(await transcribeRecordings(t.store, { cfg: CFG, drive: null, fetchImpl: notReady.fetchImpl, now: new Date(now.getTime() + 99 * 3600_000) })).toMatchObject({ checked: 0 });

    const ok = fakeNet();
    expect((await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: ok.fetchImpl, retry: true })).status).toBe("done");
    expect(await t.get()).toMatchObject({ transcript_status: "done", transcript_attempts: 0 });
  });

  it("the batch job adds a missing Drive copy without calling Groq again", async () => {
    const t = await withRecording();
    const net = fakeNet();
    await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: net.fetchImpl });
    const d = fakeDrive();
    expect(await transcribeRecordings(t.store, { cfg: CFG, drive: d.drive, fetchImpl: net.fetchImpl })).toMatchObject({ done: 1, checked: 1 });
    expect(d.files).toHaveLength(1);
    expect(net.groq).toHaveLength(2);
  });

  it("does nothing without a key", async () => {
    const t = await withRecording();
    expect(await transcribeRecording(t.store, t.rec.id, { cfg: null })).toMatchObject({ status: "off" });
    expect(await transcribeRecordings(t.store, { cfg: null })).toMatchObject({ skipped: "GROQ_API_KEY not set" });
    expect((await t.get()).transcript_status ?? null).toBeNull();
  });
});

describe("transcript on the call page and on Drive", () => {
  it("is part of the call detail for people who may hear the recording", async () => {
    const t = await withRecording();
    await transcribeRecording(t.store, t.rec.id, { cfg: CFG, drive: null, fetchImpl: fakeNet().fetchImpl });
    const admin = { id: "u1", name: "A", email: null, role: "admin" as const, memberId: null, mode: "demo" as const };
    const d = await getCallDetail(t.store, t.call.id, { user: admin });
    expect(d.recordings[0]).toMatchObject({ transcript_status: "done", transcript: expect.stringContaining("Namaste"), transcript_on_drive: false });
    expect(typeof d.transcripts).toBe("boolean");
  });

  it("the .txt names an unknown caller and a voicemail", () => {
    const call = { direction: "inbound", from_number: "+919811111111", to_number: "+91", started_at: "2026-11-23T08:35:00Z" } as Call;
    const txt = transcriptFile({ kind: "voicemail", transcript: null, transcript_en: "Please call me.", transcript_language: "english" } as Recording, call, { client: null, agent: null });
    expect(txt).toMatch(/Client: Unknown caller \+919811111111[\s\S]*Agent: Voicemail[\s\S]*--- English ---\nPlease call me\./);
    expect(txt).not.toContain("--- As spoken ---");
  });

  it("validates the request", () => {
    expect(transcribeSchema.safeParse({ recording_id: "6f1c2a4e-8a52-4a8e-9a4b-2b7d6f0c1a11" }).success).toBe(true);
    expect(transcribeSchema.safeParse({ recording_id: "6f1c2a4e-8a52-4a8e-9a4b-2b7d6f0c1a11", retry: true }).success).toBe(true);
    expect(transcribeSchema.safeParse({ recording_id: "abc" }).success).toBe(false);
    expect(transcribeSchema.safeParse({ recording_id: "6f1c2a4e-8a52-4a8e-9a4b-2b7d6f0c1a11", retry: "yes" }).success).toBe(false);
  });
});

describe("transcript retry waits (2026-12-01)", () => {
  it("waits longer after each failure and stops after the last try", async () => {
    const { transcriptRetryDue } = await import("@/lib/services/recording.service");
    const at = new Date("2026-12-01T10:00:00Z");
    const after = (min: number) => new Date(at.getTime() + min * 60_000);
    const r = (n: number) => ({ transcript_attempts: n, transcript_updated_at: at.toISOString() });
    expect(transcriptRetryDue(r(1), after(1))).toBe(false);
    expect(transcriptRetryDue(r(1), after(2))).toBe(true);
    expect(transcriptRetryDue(r(3), after(29))).toBe(false);
    expect(transcriptRetryDue(r(3), after(60))).toBe(true);
    expect(transcriptRetryDue(r(7), after(719))).toBe(false);
    expect(transcriptRetryDue(r(7), after(720))).toBe(true);
    expect(transcriptRetryDue(r(8), after(99_999))).toBe(false);
    expect(transcriptRetryDue({ transcript_attempts: 2, transcript_updated_at: null }, at)).toBe(true);
  });
});
