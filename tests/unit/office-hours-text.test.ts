import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { fillOfficeHours, spokenDays, spokenTime } from "@/lib/utils/office-hours-text";
import { DEFAULT_AFTER_HOURS_PROMPT, DEFAULT_ENGLISH_PROMPTS, DEFAULT_ROUTING_CONFIG, OLD_AFTER_HOURS_PROMPTS, upgradePrompts } from "@/lib/constants";
import { loadRoutingConfig } from "@/lib/routing/department.service";
import { routingConfigSchema } from "@/lib/validations";
import { setPrompts, setup } from "../helpers";

/** The after-hours message follows Settings -> Office hours (2026-11-27). */
describe("office hours as spoken words", () => {
  it("days: ranges, short runs, lists and every day", () => {
    expect(spokenDays([1, 2, 3, 4, 5, 6], "en")).toBe("Monday to Saturday");
    expect(spokenDays([6, 5, 4, 3, 2, 1], "hi")).toBe("सोमवार से शनिवार");
    expect(spokenDays([1, 2, 3, 4, 5], "en")).toBe("Monday to Friday");
    expect(spokenDays([1, 3, 5], "en")).toBe("Monday, Wednesday and Friday");
    expect(spokenDays([1, 2, 4, 5, 6], "hi")).toBe("सोमवार और मंगलवार और गुरुवार से शनिवार");
    expect(spokenDays([1, 2, 3, 4, 5, 6, 0], "en")).toBe("every day");
    expect(spokenDays([6, 0], "en")).toBe("Saturday and Sunday");
    expect(spokenDays([0, 1, 2, 3, 4, 5, 6], "hi")).toBe("हर दिन");
  });

  it("times in English and Hindi", () => {
    expect(spokenTime("18:00", "en")).toBe("6 PM");
    expect(spokenTime("10:00", "en")).toBe("10 AM");
    expect(spokenTime("09:30", "en")).toBe("9:30 AM");
    expect(spokenTime("12:00", "en")).toBe("12 noon");
    expect(spokenTime("18:00", "hi")).toBe("शाम 6 बजे");
    expect(spokenTime("10:00", "hi")).toBe("सुबह 10 बजे");
    expect(spokenTime("13:00", "hi")).toBe("दोपहर 1 बजे");
    expect(spokenTime("09:30", "hi")).toBe("सुबह 9 बजकर 30 मिनट");
    expect(spokenTime("21:00", "hi")).toBe("रात 9 बजे");
  });

  it("fills the placeholders and leaves other text alone", () => {
    const oh = { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "18:00" };
    expect(fillOfficeHours(DEFAULT_ENGLISH_PROMPTS.after_hours, oh, "en")).toBe("Thank you for calling Single Key Advisory. Our office is open Monday to Saturday, 10 AM to 6 PM. We will call you back on the next working day.");
    expect(fillOfficeHours(DEFAULT_AFTER_HOURS_PROMPT, oh, "hi")).toContain("सोमवार से शनिवार, सुबह 10 बजे se शाम 6 बजे tak khula rehta hai");
    expect(fillOfficeHours("No hours here.", oh, "en")).toBe("No hours here.");
  });
});

describe("after-hours call", () => {
  it("says the hours from Settings: closing at 6 PM is spoken as 6 PM", async () => {
    const t = await setup({ defaultLanguage: true }); // English first
    const value = { ...DEFAULT_ROUTING_CONFIG.office_hours, end: "18:00" };
    await t.store.update("routing_config", "office_hours", { value }).catch(() => t.store.insert("routing_config", { key: "office_hours", value }));
    const s = await E.startInbound(t.ctx(new Date("2026-11-02T13:00:00Z")), { from: t.phone }); // Monday 18:30 IST
    expect(s.action).toBe("voicemail");
    expect(s.prompt).toContain("Monday to Saturday, 10 AM to 6 PM");
    expect(s.prompt).not.toMatch(/[{}]/);
  });

  it("messages saved with the old fixed '7 PM' wording follow the hours too; custom wording is never changed", async () => {
    const t = await setup();
    await setPrompts(t.store, { after_hours: OLD_AFTER_HOURS_PROMPTS.hi[0], after_hours_en: OLD_AFTER_HOURS_PROMPTS.en[0] });
    const cfg = await loadRoutingConfig(t.store);
    expect(cfg.prompts.after_hours).toBe(DEFAULT_AFTER_HOURS_PROMPT);
    expect(cfg.prompts.after_hours_en).toBe(DEFAULT_ENGLISH_PROMPTS.after_hours);
    expect(upgradePrompts({ after_hours: "We are closed. Call 10 to 7." }).after_hours).toBe("We are closed. Call 10 to 7.");
  });

  it("validation allows only {days}, {opens} and {closes} in the after-hours message", () => {
    const ok = (after_hours: string) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...DEFAULT_ROUTING_CONFIG.prompts, after_hours } }).success;
    expect(ok("We open {days}, {opens} to {closes}.")).toBe(true);
    expect(ok("We are closed now, sorry.")).toBe(true);
    expect(ok("We open at {open_time}.")).toBe(false);
  });
});
