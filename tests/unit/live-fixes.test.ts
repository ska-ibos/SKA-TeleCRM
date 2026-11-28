import { describe, expect, it } from "vitest";
import { teamMemberPatchSchema, routingConfigSchema } from "@/lib/validations";
import { buildReport } from "@/lib/services/report.service";
import { MemoryStore } from "@/lib/data/memory.store";
import { DEFAULT_ROUTING_CONFIG } from "@/lib/constants";

describe("team member PATCH", () => {
  it("changes only the fields that are sent (no defaults filled in)", () => {
    expect(teamMemberPatchSchema.parse({ role: "manager" })).toEqual({ role: "manager" });
    expect(teamMemberPatchSchema.parse({ is_active: false })).toEqual({ is_active: false });
  });
  it("still validates and normalises what is sent", () => {
    expect(teamMemberPatchSchema.parse({ phone: "98765 43210", email: "" })).toEqual({ phone: "+919876543210", email: null });
    expect(() => teamMemberPatchSchema.parse({ status: "asleep" })).toThrow();
  });
});

describe("reports with live telephony", () => {
  it("leave simulated calls out of the numbers when asked", async () => {
    const store = new MemoryStore();
    const base = { direction: "inbound", from_number: "+919800000001", to_number: "OPS", status: "completed", started_at: "2026-11-02T06:00:00.000Z", answered_at: "2026-11-02T06:00:10.000Z", provider: "simulation" };
    await store.insert("calls", { ...base, is_simulated: true });
    await store.insert("calls", { ...base, is_simulated: false, provider: "exotel" });
    expect((await buildReport(store, {})).totals.total).toBe(2);
    const live = await buildReport(store, {}, { excludeSimulated: true });
    expect(live.totals.total).toBe(1);
    expect(live.scanned).toBe(2);
  });
});

describe("live prompts", () => {
  it("default the welcome and recording notice for settings saved before they existed", () => {
    const { known_caller: _k, recording_notice: _r, ...old } = DEFAULT_ROUTING_CONFIG.prompts;
    const cfg = routingConfigSchema.parse({ ...DEFAULT_ROUTING_CONFIG, prompts: old });
    expect(cfg.prompts.known_caller).toBe("Namaste {name} ji!");
    expect(cfg.prompts.recording_notice).toMatch(/record ki ja rahi hai/);
  });
  it("allow an empty recording notice and reject unknown placeholders", () => {
    const p = { ...DEFAULT_ROUTING_CONFIG.prompts, recording_notice: "", known_caller: "Hello {client}" };
    const r = routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: p });
    expect(r.success).toBe(false);
    expect(routingConfigSchema.parse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...p, known_caller: "" } }).prompts.recording_notice).toBe("");
  });
});

describe("English prompts", () => {
  const P = DEFAULT_ROUTING_CONFIG.prompts;
  const parse = (prompts: Record<string, unknown>) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts });
  const issue = (prompts: Record<string, unknown>, path: string) => {
    const r = parse(prompts);
    expect(r.success).toBe(false);
    return r.error!.issues.find((i) => i.path.join(".") === `prompts.${path}`)?.message;
  };

  it("fill in the English option and messages for settings saved before they existed", () => {
    const old = Object.fromEntries(Object.entries(P).filter(([k]) => !k.endsWith("_en") && k !== "language_option" && k !== "main_language"));
    const cfg = parse(old);
    expect(cfg.success).toBe(true);
    expect(cfg.data!.prompts.main_language).toBe("en");
    expect(cfg.data!.prompts.language_option).toBe("Hindi mein baat karne ke liye 0 dabaiye.");
    expect(cfg.data!.prompts.after_hours_en).toMatch(/open {days}, {opens} to {closes}/); // filled from the office hours when spoken
    expect(cfg.data!.prompts.known_caller_en).toBe("Hello {name}!");
    expect(cfg.data!.prompts.greeting_en).toMatch(/^Welcome to Single Key Advisory/);
    expect(cfg.data!.prompts.sticky_offer_en).toContain("{name}");
  });
  it("reject an unknown main language", () => {
    expect(issue({ ...P, main_language: "gu" }, "main_language")).toMatch(/English or Hindi/);
  });
  it("allow an empty English welcome and recording notice (skipped), but check their placeholders", () => {
    expect(parse({ ...P, known_caller_en: "", recording_notice_en: "" }).success).toBe(true);
    expect(issue({ ...P, known_caller_en: "Hi {client}" }, "known_caller_en")).toMatch(/Only {name}/);
    expect(issue({ ...P, after_hours_en: "Bye" }, "after_hours_en")).toMatch(/English/);
  });
  it("allow turning English off with an empty option", () => {
    expect(parse({ ...P, language_option: "  " }).data?.prompts.language_option).toBe("");
  });
  it("reject an option that does not mention 0, or uses placeholders", () => {
    expect(issue({ ...P, language_option: "For English, press 9." }, "language_option")).toMatch(/press 0/);
    expect(issue({ ...P, language_option: "Press 0 {name}" }, "language_option")).toMatch(/placeholders/);
    expect(issue({ ...P, language_option: "0".repeat(201) }, "language_option")).toMatch(/at most 200/);
  });
  it("apply the same rules to the English messages as to the Hindi ones", () => {
    expect(issue({ ...P, sticky_offer_en: "Press 1 for your last agent." }, "sticky_offer_en")).toMatch(/\{name\}/);
    expect(issue({ ...P, connecting_en: "Connecting you to {name}." }, "connecting_en")).toMatch(/\{extension\}/);
    expect(issue({ ...P, connecting_en: "Connecting {agent}, extension {extension}" }, "connecting_en")).toMatch(/Only \{name\} and \{extension\}/);
    expect(issue({ ...P, greeting_en: "Hi" }, "greeting_en")).toBeTruthy();
    expect(issue({ ...P, voicemail_en: "x".repeat(501) }, "voicemail_en")).toBeTruthy();
  });
});
