import { describe, expect, it } from "vitest";
import { joinWav, pcmOf, pcmToWav, resamplePcm16, wavHeader, WAV_RATE } from "@/lib/voice/wav";
import { forgetTtsModels, synthesize, ttsConfig } from "@/lib/voice/gemini-tts";
import { CLIP_FILE, clipKey, clipsReady, makeClips, memoryClips, prepareLater, voiceFile, voiceMode, voiceUrl } from "@/lib/voice/voice.service";

const ENV = { GEMINI_API_KEY: "test-key", EXOTEL_NATURAL_VOICE: "on", APP_BASE_URL: "https://telecrm.example.com" };
const tone = (samples: number) => { const b = Buffer.alloc(samples * 2); for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 10)), i * 2); return b; };
const clip = (ms = 100) => pcmToWav(tone((24000 * ms) / 1000), 24000);

describe("WAV for Exotel (8 kHz, 16-bit, mono)", () => {
  it("writes a correct header", () => {
    const h = wavHeader(1600);
    expect(h.toString("ascii", 0, 4)).toBe("RIFF");
    expect(h.readUInt32LE(24)).toBe(8000); // sample rate
    expect(h.readUInt16LE(22)).toBe(1); // mono
    expect(h.readUInt16LE(34)).toBe(16); // bits
    expect(h.readUInt32LE(40)).toBe(1600);
  });
  it("resamples 24 kHz to 8 kHz (one third of the samples) and joins clips with a pause", () => {
    expect(resamplePcm16(tone(24000), 24000).length / 2).toBe(WAV_RATE);
    const a = clip(100), b = clip(200);
    const joined = joinWav([a, b], 250);
    expect(pcmOf(joined).length).toBe(pcmOf(a).length + pcmOf(b).length + 2000 * 2);
    expect(joined.readUInt32LE(40)).toBe(pcmOf(joined).length);
    expect(() => pcmOf(Buffer.from("not a wav file at all, definitely not one........"))).toThrow(/Not a WAV/);
  });
});

describe("Gemini text-to-speech", () => {
  const audio = Buffer.from(tone(2400)).toString("base64");
  const fake = (gen: (body: { voice: string; text: string }) => Response) => (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/models?")) return Response.json({ models: [{ name: "models/gemini-3.5-flash" }, { name: "models/gemini-3.5-flash-preview-tts" }, { name: "models/gemini-3.5-pro-preview-tts" }] });
    const body = JSON.parse(String(init?.body));
    return gen({ voice: body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, text: body.contents[0].parts[0].text });
  }) as typeof fetch;

  it("uses a flash TTS model and the warm female voice, and returns an 8 kHz WAV", async () => {
    forgetTtsModels();
    const seen: string[] = [], said: string[] = [];
    const wav = await synthesize("Namaste", { env: { GEMINI_API_KEY: "k" }, fetcher: fake(({ voice, text }) => { seen.push(voice); said.push(text); return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: audio } }] } }] }); }) });
    expect(seen).toEqual(["Sulafat"]);
    expect(said).toEqual(["Namaste"]); // only the words: no style instruction that could be read aloud
    expect(wav.readUInt32LE(24)).toBe(8000);
    expect(pcmOf(wav).length / 2).toBe(800);
  });
  it("falls back to Kore when the voice is unknown; a used-up quota says so", async () => {
    forgetTtsModels();
    const seen: string[] = [];
    await synthesize("Hi", { env: { GEMINI_API_KEY: "k" }, fetcher: fake(({ voice }) => { seen.push(voice); return voice === "Sulafat" ? new Response("bad voice", { status: 400 }) : Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: audio } }] } }] }); }) });
    expect(seen).toEqual(["Sulafat", "Kore"]);
    forgetTtsModels();
    await expect(synthesize("Hi", { env: { GEMINI_API_KEY: "k" }, fetcher: fake(() => new Response("", { status: 429 })) })).rejects.toThrow(/quota/);
  });
  it("checks its settings", async () => {
    expect(ttsConfig({})).toBeNull();
    expect(() => ttsConfig({ GEMINI_API_KEY: "k", GEMINI_TTS_VOICE: "bad voice!" })).toThrow(/GEMINI_TTS_VOICE/);
    await expect(synthesize("x", { env: {} })).rejects.toThrow(/GEMINI_API_KEY/);
    await expect(synthesize(" ", { env: { GEMINI_API_KEY: "k" } })).rejects.toThrow(/1-1500/);
  });
});

describe("Microsoft Edge voice (free, 2026-12-04)", () => {
  it("decodes Edge's MP3 into an 8 kHz WAV", async () => {
    const { mp3ToWav } = await import("@/lib/voice/edge-tts");
    const { readFileSync } = await import("node:fs");
    const wav = await mp3ToWav(readFileSync("tests/fixtures/edge-voice-sample.mp3"));
    expect(wav.readUInt32LE(24)).toBe(8000);
    const seconds = pcmOf(wav).length / 2 / 8000;
    expect(seconds).toBeGreaterThan(9);
    expect(seconds).toBeLessThan(11);
  });
  it("checks the voice name, converts samples, and keys clips by provider and voice", async () => {
    const { edgeVoice, floatToPcm16 } = await import("@/lib/voice/edge-tts");
    const { voiceId, voiceProvider } = await import("@/lib/voice/voice.service");
    expect(edgeVoice({})).toBe("hi-IN-SwaraNeural"); // one voice for English and Hindi (2026-12-04)
    expect(edgeVoice({}, "नमस्ते")).toBe("hi-IN-SwaraNeural");
    expect(edgeVoice({ EDGE_TTS_VOICE: "en-IN-NeerjaNeural" }, "नमस्ते")).toBe("en-IN-NeerjaNeural"); // same voice unless EDGE_TTS_VOICE_HI is set
    expect(edgeVoice({ EDGE_TTS_VOICE: "en-IN-NeerjaNeural", EDGE_TTS_VOICE_HI: "hi-IN-SwaraNeural" }, "नमस्ते")).toBe("hi-IN-SwaraNeural");
    expect(() => edgeVoice({ EDGE_TTS_VOICE: "Neerja; rm -rf" })).toThrow(/EDGE_TTS_VOICE/);
    expect(floatToPcm16(new Float32Array([0, 1, -1, 2])).readInt16LE(2)).toBe(32767);
    expect(voiceProvider({})).toBe("edge");
    expect(voiceId({})).toBe("edge:hi-IN-SwaraNeural");
    expect(clipKey("Hello", {})).not.toBe(clipKey("Hello", { EDGE_TTS_VOICE: "en-IN-PrabhatNeural" }));
    expect(clipKey("Hello", {})).not.toBe(clipKey("Hello", { VOICE_PROVIDER: "gemini", GEMINI_API_KEY: "k" }));
  });
});

describe("natural voice for the IVR", () => {
  it("is on only with the switch and an https address (and the key when Gemini is chosen)", () => {
    expect(voiceMode(ENV)).toBe("on");
    expect(voiceMode({ ...ENV, EXOTEL_NATURAL_VOICE: "warm" })).toBe("warm");
    expect(voiceMode({ ...ENV, EXOTEL_NATURAL_VOICE: "yes" })).toBe("off");
    expect(voiceMode({ ...ENV, GEMINI_API_KEY: "" })).toBe("on"); // Edge (default) needs no key
    expect(voiceMode({ ...ENV, GEMINI_API_KEY: "", VOICE_PROVIDER: "gemini" })).toBe("off");
    expect(voiceMode({ ...ENV, APP_BASE_URL: "http://insecure.example.com" })).toBe("off");
  });

  it("answers an audio address once every sentence has a clip, and serves the joined WAV", async () => {
    const clips = memoryClips();
    const spoken: string[] = [];
    const url = await voiceUrl(["Hello Tapovan!", "This call is recorded."], { env: ENV, clips, speak: async (t) => { spoken.push(t); return clip(); } });
    expect(spoken).toEqual(["Hello Tapovan!", "This call is recorded."]);
    expect(url).toMatch(/^https:\/\/telecrm\.example\.com\/api\/exotel\/voice\/[a-f0-9]{20}-[a-f0-9]{20}\.wav$/);
    const file = url!.split("/").pop()!;
    expect(CLIP_FILE.test(file)).toBe(true);
    expect((await voiceFile(file, clips))!.toString("ascii", 0, 4)).toBe("RIFF");
    // the second time nothing is generated
    await voiceUrl(["Hello Tapovan!", "This call is recorded."], { env: ENV, clips, speak: async (t) => { spoken.push(t); return clip(); } });
    expect(spoken).toHaveLength(2);
  });

  it("uses Exotel's voice when off, when a clip takes too long, or when making it fails", async () => {
    const clips = memoryClips();
    expect(await voiceUrl(["Hi"], { env: { ...ENV, EXOTEL_NATURAL_VOICE: "off" }, clips, speak: async () => clip() })).toBeNull();
    expect(await voiceUrl(["Slow"], { env: ENV, clips, budgetMs: 20, speak: () => new Promise((r) => setTimeout(() => r(clip()), 200)) })).toBeNull();
    expect(await voiceUrl(["Broken"], { env: ENV, clips, speak: async () => { throw new Error("boom"); } })).toBeNull();
    await new Promise((r) => setTimeout(r, 250)); // the slow one finished in the background
    expect(await clips.has(clipKey("Slow", ENV))).toBe(true);
  });

  it("clipsReady only checks; prepareLater makes them in the background (for the next call)", async () => {
    const clips = memoryClips();
    expect(await clipsReady(["Hello Tapovan!"], { env: ENV, clips })).toBe(false);
    expect(clips.map.size).toBe(0); // checking makes nothing
    await prepareLater(["Hello Tapovan!"], { env: ENV, clips, speak: async () => clip() });
    await new Promise((r) => setTimeout(r, 20));
    expect(await clipsReady(["Hello Tapovan!"], { env: ENV, clips })).toBe(true);
    expect(await clipsReady(["Hello Tapovan!"], { env: { ...ENV, EXOTEL_NATURAL_VOICE: "off" }, clips })).toBe(false);
  });

  it("serves nothing for unknown or malformed names", async () => {
    const clips = memoryClips();
    expect(await voiceFile("../../etc/passwd", clips)).toBeNull();
    expect(await voiceFile(`${"a".repeat(20)}.wav`, clips)).toBeNull();
    expect(CLIP_FILE.test(`${"a".repeat(20)}-${"b".repeat(19)}.wav`)).toBe(false);
  });

  it("makeClips skips ready ones, keeps to its limit and stops when the quota is used up", async () => {
    const clips = memoryClips();
    expect(await makeClips(clips, ["a", "b", "c"], { limit: 2, speak: async () => clip() })).toEqual({ made: 2 });
    expect(await makeClips(clips, ["a", "b", "c"], { speak: async () => clip() })).toEqual({ made: 1 });
    const r = await makeClips(clips, ["d", "e"], { speak: async () => { throw new Error("Gemini text-to-speech quota used up for now (429)"); } });
    expect(r.made).toBe(0);
    expect(r.errors).toHaveLength(1);
  });
});

describe("ready-made prompt files served straight from storage (2026-12-04)", () => {
  const withPublic = () => { const c = memoryClips(); return Object.assign(c, { directUrl: async (n: string) => `https://cdn.example.com/tc-voice/${n}.wav?token=signed` }); };
  it("one sentence: its own stored file; several: one joined file, made once and stored", async () => {
    const clips = withPublic();
    const speak = async () => clip();
    const one = await voiceUrl(["Welcome."], { env: ENV, clips, speak });
    expect(one).toBe(`https://cdn.example.com/tc-voice/${clipKey("Welcome.", ENV)}.wav?token=signed`);
    const two = await voiceUrl(["Welcome.", "Press 1."], { env: ENV, clips, speak });
    const name = `${clipKey("Welcome.", ENV)}-${clipKey("Press 1.", ENV)}`;
    expect(two).toBe(`https://cdn.example.com/tc-voice/${name}.wav?token=signed`);
    expect(pcmOf(clips.map.get(name)!).length).toBe(pcmOf(clip()).length * 2 + 2000 * 2); // joined with the pause
    const before = clips.map.size;
    await voiceUrl(["Welcome.", "Press 1."], { env: ENV, clips, speak });
    expect(clips.map.size).toBe(before); // not made again
  });
  it("if storing the joined file is slow, this call gets the route (which joins on the fly)", async () => {
    const clips = withPublic();
    await makeClips(clips, ["A.", "B."], { env: ENV, speak: async () => clip() });
    const put = clips.put.bind(clips);
    clips.put = async (k, w) => { await new Promise((r) => setTimeout(r, 2500)); return put(k, w); };
    const url = await voiceUrl(["A.", "B."], { env: ENV, clips });
    expect(url).toMatch(/^https:\/\/telecrm\.example\.com\/api\/exotel\/voice\/[a-f0-9]{20}-[a-f0-9]{20}\.wav$/);
  });
});

describe("clip index: two calls at the same moment (2026-12-04)", () => {
  it("a lookup arriving while the bucket is being listed waits for that listing (no false 'missing')", async () => {
    const { clipIndex } = await import("@/lib/voice/voice.service");
    let lists = 0;
    const index = clipIndex(async () => { lists++; await new Promise((r) => setTimeout(r, 300)); return ["aaa.wav", "bbb.wav"]; });
    const [first, second] = await Promise.all([index.has("aaa"), index.has("bbb")]); // two calls together
    expect(first).toBe(true);
    expect(second).toBe(true); // before the fix: false -> Exotel's voice for the second caller
    expect(lists).toBe(1); // one listing for both
    expect(await index.has("ccc")).toBe(false);
    expect(lists).toBe(1); // not listed again within the minute
  });
  it("a failed listing is tried again by the next lookup", async () => {
    const { clipIndex } = await import("@/lib/voice/voice.service");
    let n = 0;
    const index = clipIndex(async () => { n++; if (n === 1) throw new Error("slow database"); return ["aaa.wav"]; });
    expect(await index.has("aaa")).toBe(false);
    expect(await index.has("aaa")).toBe(true);
  });
});
