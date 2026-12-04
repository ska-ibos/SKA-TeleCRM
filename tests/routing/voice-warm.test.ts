import { describe, expect, it } from "vitest";
import { voiceTexts, warmVoice } from "@/lib/voice/voice-warm";
import { memoryClips } from "@/lib/voice/voice.service";
import { pcmToWav } from "@/lib/voice/wav";
import { setup } from "../helpers";

describe("natural voice warm-up (2026-12-02)", () => {
  it("prepares the menu, re-prompt and each person's offers in both languages", async () => {
    const t = await setup();
    await t.store.update("team_members", t.member("Hiren").id, { phone: "+919800011111" });
    const texts = await voiceTexts(t.store);
    expect(texts.some((x) => x.startsWith("For English, press 0. Single Key Advisory"))).toBe(true); // first menu
    expect(texts.some((x) => x.startsWith("Welcome to Single Key Advisory"))).toBe(true); // after 0
    expect(texts).toContain("For English, press 0. Pichhli baar aapki baat Hiren se hui thi. Hiren se baat karne ke liye 1 dabaiye. Baaki options ke liye 2 dabaiye.");
    expect(texts.some((x) => x.includes("Hiren") && x.includes("G S T"))).toBe(true); // sticky offer per department (short forms spelled out)
    expect(texts.some((x) => x.includes("Komal"))).toBe(false); // no mobile: never rung, so never offered
    expect(texts.join(" ")).toContain("M I S");
    // the say-step sentences for each person with a mobile
    expect(texts).toContain("Hiren abhi uplabdh nahi hain, isliye aapki call hamari team ko transfer ki ja rahi hai.");
    expect(texts).toContain("We are connecting you to Hiren.");
    expect(texts.some((x) => /^Single Key Advisory ko call karne ke liye dhanyavaad/.test(x))).toBe(true);
  });
  it("prepares the welcome by name for clients who called in the last 30 days", async () => {
    const t = await setup();
    const now = new Date();
    await t.store.insert("calls", { direction: "inbound", client_id: t.client.id, from_number: t.phone, to_number: "+911234567890", status: "completed", is_simulated: false, provider: "exotel", started_at: new Date(now.getTime() - 86_400_000).toISOString() });
    const texts = await voiceTexts(t.store);
    expect(texts).toContain("Namaste Rahul Client ji!");
  });

  it("makes a few clips per run", async () => {
    const t = await setup();
    const clips = memoryClips();
    const r = await warmVoice(t.store, { clips, limit: 3, speak: async () => pcmToWav(Buffer.alloc(480), 24000) });
    expect(r).toMatchObject({ made: 3 });
    expect([...clips.map.keys()].filter((k) => !k.includes("-"))).toHaveLength(3); // 3 sentence clips (joined prompt files come extra)
  });
});

describe("whole prompts prepared as files (2026-12-04)", () => {
  it("re-prompt + menu and notice + menu are joined once their sentences exist", async () => {
    const { voicePrompts } = await import("@/lib/voice/voice-warm");
    const { prejoin, clipKey } = await import("@/lib/voice/voice.service");
    const t = await setup();
    const prompts = await voicePrompts(t.store);
    expect(prompts.some((p) => p.length === 2 && /sahi input nahi mila/.test(p[0]))).toBe(true); // re-prompt + menu (Hindi main in tests)
    const clips = memoryClips();
    const speak = async () => pcmToWav(Buffer.alloc(480), 24000);
    expect(await prejoin(clips, prompts)).toBe(0); // no sentence clips yet: nothing joined
    const { makeClips } = await import("@/lib/voice/voice.service");
    await makeClips(clips, prompts.flat(), { speak });
    const joined = await prejoin(clips, prompts, { limit: 500 });
    expect(joined).toBeGreaterThan(0);
    expect(clips.map.has(prompts[0].map((x) => clipKey(x)).join("-"))).toBe(true);
    expect(await prejoin(clips, prompts, { limit: 500 })).toBe(0); // not made twice
  });
});
