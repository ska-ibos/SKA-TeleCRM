import { describe, expect, it } from "vitest";
import { transcribe, transcriptConfig, transcriptProblem, type TranscriptConfig } from "@/lib/transcription/groq";
import { GEMINI_FALLBACKS, MAX_GEMINI_BYTES, geminiLines, seconds } from "@/lib/transcription/gemini";

/** Google Gemini as the transcript provider (2026-11-28, Groq sign-up was blocked). No network. */
const KEY = "AIzaTest0123456789abcdefghijklmnopqrstu";
const GROQ = "gsk_test0123456789abcdefghijklmnop";
const CFG: TranscriptConfig = { provider: "gemini", apiKey: KEY, mode: "both", model: "gemini-3.5-flash" };

type Sent = { url: URL; key: string | null; body: { contents: { parts: ({ text?: string; inline_data?: { mime_type: string; data: string } })[] }[] } };
function fakeGemini(answer: unknown, opts: { status?: number; body?: string; finish?: string; down?: Record<string, number> } = {}) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== "generativelanguage.googleapis.com") throw new Error(`unexpected ${url.href}`);
    sent.push({ url, key: new Headers(init.headers).get("x-goog-api-key"), body: JSON.parse(String(init.body)) });
    const model = url.pathname.split("/").pop()!.replace(":generateContent", "");
    if (opts.down?.[model]) return new Response("{}", { status: opts.down[model] });
    if (opts.status) return new Response(opts.body ?? JSON.stringify({ error: { message: `echo ${KEY}` } }), { status: opts.status });
    const text = typeof answer === "string" ? answer : JSON.stringify(answer);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: opts.finish ?? "STOP" }] }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, sent };
}
const HINDI = { language: "Hindi", lines: [{ start: "00:00", text: "Namaste,", english: "Hello," }, { start: "1:05", text: "mujhe GST mein madad chahiye.", english: "I need help with GST." }] };
const audio = Buffer.from([1, 2, 3]);

describe("Gemini settings", () => {
  it("uses Gemini when only GEMINI_API_KEY is set, Groq first when both are, or TRANSCRIPT_PROVIDER", () => {
    expect(transcriptConfig({ GEMINI_API_KEY: KEY })).toEqual({ provider: "gemini", apiKey: KEY, mode: "both", model: "gemini-3.5-flash" });
    expect(transcriptConfig({ GEMINI_API_KEY: KEY, GROQ_API_KEY: GROQ })?.provider).toBe("groq");
    expect(transcriptConfig({ GEMINI_API_KEY: KEY, GROQ_API_KEY: GROQ, TRANSCRIPT_PROVIDER: "Gemini" })?.provider).toBe("gemini");
    expect(transcriptConfig({ GEMINI_API_KEY: KEY, GEMINI_MODEL: "gemini-2.5-flash-lite" })?.model).toBe("gemini-2.5-flash-lite");
  });
  it("names what is wrong, never the key", () => {
    expect(transcriptProblem({ TRANSCRIPT_PROVIDER: "openai", GEMINI_API_KEY: KEY })).toMatch(/^TRANSCRIPT_PROVIDER must be one of/);
    expect(transcriptProblem({ TRANSCRIPT_PROVIDER: "gemini", GROQ_API_KEY: GROQ })).toBe("TRANSCRIPT_PROVIDER is gemini but GEMINI_API_KEY is not set");
    const bad = transcriptProblem({ GEMINI_API_KEY: `"${KEY}"` });
    expect(bad).toMatch(/GEMINI_API_KEY does not look like a Gemini API key/);
    expect(bad).not.toContain(KEY);
    expect(transcriptProblem({ GEMINI_API_KEY: KEY, GEMINI_MODEL: "gpt-4o" })).toMatch(/GEMINI_MODEL/);
    expect(transcriptConfig({ GEMINI_API_KEY: KEY, GEMINI_MODEL: "../x" })).toBeNull();
  });
  it("reads times and builds [mm:ss] lines", () => {
    expect(seconds("01:05")).toBe(65);
    expect(seconds("1:02:03")).toBe(3723);
    expect(seconds(12.7)).toBe(12.7);
    expect(seconds("soon")).toBe(0);
    expect(geminiLines([{ start: "2:05", text: "  Bye\n now " }, { start: "2:10", text: "" }], "text")).toBe("[02:05] Bye now");
    expect(geminiLines([], "text")).toBeNull();
  });
});

describe("transcribe with Gemini", () => {
  it("default model: a retired (404) or busy (503) model moves on to the next; a chosen GEMINI_MODEL does not", async () => {
    let net = fakeGemini(HINDI, { down: { "gemini-3.5-flash": 404, "gemini-3.8-flash": 503 } });
    expect((await transcribe(audio, "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).text).toContain("Namaste");
    expect(net.sent.map((s) => s.url.pathname.split("/").pop())).toEqual(GEMINI_FALLBACKS.map((m) => `${m}:generateContent`));
    net = fakeGemini(HINDI, { down: { "gemini-2.5-flash": 404 } });
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, model: "gemini-2.5-flash" }, net.fetchImpl)).rejects.toThrow(/no longer offers the Gemini model "gemini-2.5-flash".*GEMINI_MODEL/);
    expect(net.sent).toHaveLength(1);
    net = fakeGemini(HINDI, { down: Object.fromEntries(GEMINI_FALLBACKS.map((m) => [m, 503])) });
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/busy/);
    // 2026-12-01: a used-up free-tier quota (429) on one model moves on too; on the last one it is reported
    net = fakeGemini(HINDI, { down: { "gemini-3.5-flash": 429 } });
    expect((await transcribe(audio, "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).text).toContain("Namaste");
    net = fakeGemini(HINDI, { down: Object.fromEntries(GEMINI_FALLBACKS.map((m) => [m, 429])) });
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/free-tier limit/);
  });
  it("'both': one request, key in the header only, MP3 sent inline; as spoken + English", async () => {
    const net = fakeGemini(HINDI);
    const r = await transcribe(audio, "audio/mpeg", "rec.mp3", CFG, net.fetchImpl);
    expect(r).toEqual({ text: "[00:00] Namaste,\n[01:05] mujhe GST mein madad chahiye.", textEn: "[00:00] Hello,\n[01:05] I need help with GST.", language: "hindi" });
    expect(net.sent).toHaveLength(1);
    const s = net.sent[0];
    expect(s.url.pathname).toBe("/v1beta/models/gemini-3.5-flash:generateContent");
    expect(s.url.search).toBe("");
    expect(s.key).toBe(KEY);
    expect(s.body.contents[0].parts[1].inline_data).toEqual({ mime_type: "audio/mp3", data: audio.toString("base64") });
  });
  it("drops the English copy for English calls; 'original' and 'english' keep one side", async () => {
    const en = { language: "english", lines: [{ start: "0:00", text: "Hello.", english: "Hello." }] };
    expect((await transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini(en).fetchImpl)).textEn).toBeNull();
    expect(await transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, mode: "original" }, fakeGemini(HINDI).fetchImpl)).toMatchObject({ textEn: null, text: expect.stringContaining("Namaste") });
    expect(await transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, mode: "english" }, fakeGemini(HINDI).fetchImpl)).toMatchObject({ text: null, textEn: expect.stringContaining("GST") });
  });
  it("explains errors without echoing the key, and refuses empty or too-large files before sending", async () => {
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini(null, { status: 400, body: '{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}' }).fetchImpl)).rejects.toThrow(/Google rejected GEMINI_API_KEY/);
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini(null, { status: 429 }).fetchImpl)).rejects.toThrow(/free-tier limit/);
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", { ...CFG, model: "gemini-x" }, fakeGemini(null, { status: 404 }).fetchImpl)).rejects.toThrow(/GEMINI_MODEL/);
    const e = (await transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini(null, { status: 400 }).fetchImpl).catch((x: Error) => x)) as Error;
    expect(e.message).not.toContain(KEY);
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini("not json {", { finish: "MAX_TOKENS" }).fetchImpl)).rejects.toThrow(/too long/);
    await expect(transcribe(audio, "audio/mpeg", "r.mp3", CFG, fakeGemini("not json {").fetchImpl)).rejects.toThrow(/unreadable/);
    const net = fakeGemini(HINDI);
    await expect(transcribe(Buffer.alloc(MAX_GEMINI_BYTES + 1), "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/14 MB/);
    await expect(transcribe(Buffer.alloc(0), "audio/mpeg", "r.mp3", CFG, net.fetchImpl)).rejects.toThrow(/empty/);
    expect(net.sent).toHaveLength(0);
  });
  it("no speech gives no text (the recording is then marked failed with 'No speech')", async () => {
    expect(await transcribe(audio, "audio/wav", "r.wav", CFG, fakeGemini({ language: "", lines: [] }).fetchImpl)).toEqual({ text: null, textEn: null, language: null });
  });
});
