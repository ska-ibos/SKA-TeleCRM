import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { assertNotInMenu, getMenuOptions, menuText, saveMenu, DEFAULT_INTRO, type MenuOption } from "@/lib/services/ivr-menu.service";
import { ivrMenuSchema } from "@/lib/validations";
import { loadRoutingConfig } from "@/lib/routing/department.service";
import { MON_11AM, setup } from "../helpers";
import type { Department } from "@/types";

type T = Awaited<ReturnType<typeof setup>>;
const dept = async (t: T, name: string) => (await t.store.list<Department>("departments", { eq: { name } }))[0];

describe("IVR menu configured from the UI (2026-12-05)", () => {
  it("before the first save the menu is the departments' keys, exactly as before", async () => {
    const t = await setup();
    const { options, saved } = await getMenuOptions(t.store);
    expect(saved).toBe(false);
    expect(options.map((o) => [o.digit, o.action])).toEqual([[1, "crm"], [2, "missed_call"], [3, "department"], [4, "department"], [5, "department"], [6, "department"], [7, "department"], [8, "department"], [9, "department"]]);
  });

  it("each key does what the menu says: CRM desk, a person, voicemail, a moved department, a brand-new department", async () => {
    const t = await setup();
    // a new department, not in any menu yet
    const payroll = await t.store.insert<Department>("departments", { name: "Payroll", kind: "department", ivr_key: null, is_active: true });
    await t.store.insert("department_members", { department_id: payroll.id, team_member_id: t.member("Komal").id });
    const gst = await dept(t, "GST");
    const options: MenuOption[] = [
      { digit: 1, action: "crm", department_id: null, member_id: null, label: "our CRM team", label_hi: null },
      { digit: 2, action: "department", department_id: gst.id, member_id: null, label: "GST", label_hi: "जी एस टी" }, // GST moved from 6 to 2
      { digit: 3, action: "department", department_id: payroll.id, member_id: null, label: "Payroll", label_hi: "पेरोल" },
      { digit: 4, action: "member", department_id: null, member_id: t.member("Shruti").id, label: "Shruti", label_hi: null },
      { digit: 5, action: "voicemail", department_id: null, member_id: null, label: "leaving a message", label_hi: "संदेश छोड़ने" },
    ];
    await saveMenu(t.store, { ...DEFAULT_INTRO, options });

    const press = async (key: string) => { const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone }); return E.handleInput(t.ctx(MON_11AM), s.callId, key); };
    expect((await press("1")).agent?.name).toBe("Jinofer"); // CRM desk
    expect((await press("2")).reason).toContain("GST"); // GST is on 2 now
    const p = await press("3");
    expect(p.reason).toContain("Payroll"); // the new department is reachable
    expect((await press("4"))).toMatchObject({ action: "dial", agent: { name: "Shruti" } });
    expect((await press("5")).action).toBe("voicemail");
    const off = await press("6"); // no longer in the menu
    expect(off.action).toBe("gather");
    expect(off.trail.join(" | ")).toContain("Key 6 is not mapped");

    // department keys follow the menu, so "2 · GST" shows everywhere; others are out of the menu
    expect((await dept(t, "GST")).ivr_key).toBe(2);
    expect((await dept(t, "Payroll")).ivr_key).toBe(3);
    expect((await dept(t, "ROC")).ivr_key).toBeNull();
    expect((await t.store.list<Department>("departments", { eq: { kind: "missed_call" } }))[0].ivr_key).toBeNull();
  });

  it("writes the spoken menu in English and Hindi and keeps the start of the menu", async () => {
    const t = await setup();
    const gst = await dept(t, "GST");
    const options: MenuOption[] = [
      { digit: 1, action: "crm", department_id: null, member_id: null, label: "our CRM team", label_hi: null },
      { digit: 6, action: "department", department_id: gst.id, member_id: null, label: "GST", label_hi: "जी एस टी" },
    ];
    await saveMenu(t.store, { intro_en: "Welcome to SKA.", intro_hi: "एस के ए में आपका स्वागत है।", options });
    const p = (await loadRoutingConfig(t.store)).prompts;
    expect(p.greeting_en).toBe("Welcome to SKA. For our CRM team, press 1. For GST, press 6.");
    expect(p.greeting).toBe("एस के ए में आपका स्वागत है। हमारी सी आर एम टीम के लिए 1 दबाइए। जी एस टी के लिए 6 दबाइए।");
    expect(p.menu_intro_en).toBe("Welcome to SKA.");
    // saving again replaces the options (old rows switched off, never deleted)
    await saveMenu(t.store, { intro_en: "Welcome to SKA.", intro_hi: "एस के ए में आपका स्वागत है।", options: options.slice(0, 1) });
    expect((await getMenuOptions(t.store)).options).toHaveLength(1);
    expect((await t.store.list("ivr_options")).length).toBe(3); // 2 + 1 rows kept
  });

  it("a department used by the menu can't be removed; others can", async () => {
    const t = await setup();
    const gst = await dept(t, "GST");
    await saveMenu(t.store, { ...DEFAULT_INTRO, options: [{ digit: 6, action: "department", department_id: gst.id, member_id: null, label: "GST", label_hi: null }] });
    await expect(assertNotInMenu(t.store, gst.id)).rejects.toMatchObject({ status: 409 });
    await expect(assertNotInMenu(t.store, (await dept(t, "ROC")).id)).resolves.toBeUndefined();
  });

  it("refuses a menu pointing to an inactive department or a person not in the team", async () => {
    const t = await setup();
    const roc = await dept(t, "ROC");
    await t.store.update("departments", roc.id, { is_active: false });
    await expect(saveMenu(t.store, { ...DEFAULT_INTRO, options: [{ digit: 9, action: "department", department_id: roc.id, member_id: null, label: "ROC", label_hi: null }] })).rejects.toMatchObject({ status: 400 });
    await expect(saveMenu(t.store, { ...DEFAULT_INTRO, options: [{ digit: 4, action: "member", department_id: null, member_id: "6f1c2b8e-1d2a-4c3b-9a8e-123456789abc", label: "Ghost", label_hi: null }] })).rejects.toMatchObject({ status: 400 });
  });

  it("validation: keys 1-9 once each, the right choice for each action, names 2-60 characters", () => {
    const id = "6f1c2b8e-1d2a-4c3b-9a8e-123456789abc";
    const base = { intro_en: "Welcome to SKA, please listen.", intro_hi: "एस के ए में आपका स्वागत है।" };
    const ok = (options: unknown[]) => ivrMenuSchema.safeParse({ ...base, options }).success;
    expect(ok([{ digit: 1, action: "crm", label: "CRM team" }])).toBe(true);
    expect(ok([{ digit: 1, action: "crm", label: "CRM team" }, { digit: 1, action: "voicemail", label: "a message" }])).toBe(false); // key twice
    expect(ok([{ digit: 0, action: "crm", label: "CRM team" }])).toBe(false); // 0 is the language key
    expect(ok([{ digit: 10, action: "crm", label: "CRM team" }])).toBe(false);
    expect(ok([{ digit: 3, action: "department", label: "GST" }])).toBe(false); // no department chosen
    expect(ok([{ digit: 3, action: "department", department_id: id, label: "GST" }])).toBe(true);
    expect(ok([{ digit: 4, action: "member", label: "Shruti" }])).toBe(false); // no person chosen
    expect(ok([{ digit: 5, action: "fax", label: "Fax" }])).toBe(false);
    expect(ok([{ digit: 5, action: "voicemail", label: "x" }])).toBe(false); // too short
    expect(ok([])).toBe(false);
  });

  it("menuText reads the options in key order", () => {
    const o = (digit: number, label: string): MenuOption => ({ digit, action: "voicemail", department_id: null, member_id: null, label, label_hi: null });
    expect(menuText("Hi.", [o(3, "C"), o(1, "A")], "en")).toBe("Hi. For A, press 1. For C, press 3.");
  });
});
