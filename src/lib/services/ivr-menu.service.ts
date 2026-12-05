import type { Store } from "../data/types";
import { AppError, badRequest } from "../data/types";
import type { Department, IvrOption, TeamMember } from "@/types";
import { forgetRoutingConfig, loadRoutingConfig } from "../routing/department.service";
import { speakable } from "../utils/speech";

/**
 * The IVR menu, configured from the UI (IVR Menu page, 2026-12-05).
 *
 * Each key 1-9 does one thing: ring the CRM desk, the missed-call callback (whoever last called
 * the caller), a department (its sticky agent / team, as before), one particular person, or go
 * to voicemail. 0 stays the language switch and 2+ digits stay extensions.
 *
 * The spoken menu ("For GST, press 6. …") is written from the options in English and Hindi and
 * saved as the greeting messages, so the rest of TeleCRM (voice clips, emergency answers,
 * Settings) keeps working with it. Each department's ivr_key follows the key that reaches it,
 * so "6 · GST" stays right everywhere (null = not in the menu).
 *
 * Until the menu is saved once, it is read from the departments' keys (the menu as it was).
 */
import { menuText, type MenuOption } from "../utils/ivr-menu-text";
export { menuText, type MenuOption };
export interface MenuIntro { intro_en: string; intro_hi: string }

export const DEFAULT_INTRO: MenuIntro = {
  intro_en: "Welcome to Single Key Advisory. If you know the extension of the team member you want, dial the extension followed by hash.",
  intro_hi: "सिंगल की एडवाइज़री में आपका स्वागत है। अगर आपको टीम मेंबर का एक्सटेंशन पता है, तो एक्सटेंशन नंबर के बाद हैश दबाइए।",
};

/** The menu's options: the saved ones, else derived from the departments' keys (never saved yet). */
export async function getMenuOptions(store: Store): Promise<{ options: MenuOption[]; saved: boolean }> {
  const rows = (await store.list<IvrOption>("ivr_options", { eq: { is_active: true }, order: { column: "digit" } }));
  if (rows.length) return { options: rows.map(toOption), saved: true };
  const depts = await store.list<Department>("departments", { eq: { is_active: true }, order: { column: "ivr_key" } });
  const options = depts.filter((d) => d.ivr_key).map((d): MenuOption => ({
    digit: d.ivr_key!, action: d.kind === "crm" ? "crm" : d.kind === "missed_call" ? "missed_call" : "department",
    department_id: d.kind === "department" ? d.id : null, member_id: null,
    label: d.kind === "crm" ? "our CRM team" : d.kind === "missed_call" ? "a missed call" : d.name, label_hi: null,
  }));
  return { options, saved: false };
}
const toOption = (r: IvrOption): MenuOption => ({ digit: r.digit, action: r.action, department_id: r.department_id, member_id: r.member_id, label: r.label, label_hi: r.label_hi });

/** What key `digit` does now, or null when no option uses it. */
export async function menuOptionFor(store: Store, digit: number): Promise<MenuOption | null> {
  return (await getMenuOptions(store)).options.find((o) => o.digit === digit) ?? null;
}

/** The saved intros (prompts.menu_intro / menu_intro_en), else the defaults. */
export async function getMenuIntro(store: Store): Promise<MenuIntro> {
  const p = (await loadRoutingConfig(store)).prompts as unknown as Record<string, string | undefined>;
  return { intro_en: p.menu_intro_en?.trim() || DEFAULT_INTRO.intro_en, intro_hi: p.menu_intro?.trim() || DEFAULT_INTRO.intro_hi };
}

/**
 * Save the menu: checks every option, replaces the active options (old rows are switched off,
 * never deleted), moves each department's key to the option that reaches it, and writes the
 * spoken menu into the greeting messages. Returns the texts so the caller can record them.
 */
export async function saveMenu(store: Store, input: MenuIntro & { options: MenuOption[] }) {
  const options = [...input.options].sort((a, b) => a.digit - b.digit);
  const digits = options.map((o) => o.digit);
  if (new Set(digits).size !== digits.length) throw badRequest("Two options use the same key");
  const [depts, team] = await Promise.all([
    store.list<Department>("departments"),
    store.list<TeamMember>("team_members", { eq: { is_active: true } }),
  ]);
  for (const o of options) {
    if (o.action === "department") {
      const d = depts.find((x) => x.id === o.department_id);
      if (!d || !d.is_active || d.kind !== "department") throw badRequest(`Key ${o.digit}: choose an active department`);
    }
    if (o.action === "member" && !team.some((m) => m.id === o.member_id)) throw badRequest(`Key ${o.digit}: choose an active team member`);
  }

  // 1) the options: switch the old ones off, add the new set
  const old = await store.list<IvrOption>("ivr_options", { eq: { is_active: true } });
  for (const r of old) await store.update("ivr_options", r.id, { is_active: false });
  for (const o of options) {
    await store.insert("ivr_options", {
      digit: o.digit, action: o.action, label: o.label.trim(), label_hi: o.label_hi?.trim() || null,
      department_id: o.action === "department" ? o.department_id : null, member_id: o.action === "member" ? o.member_id : null, is_active: true,
    });
  }

  // 2) department keys follow the menu (two passes: free every key first, keys are unique)
  const want = new Map<string, number>();
  for (const o of options) {
    const d = o.action === "department" ? depts.find((x) => x.id === o.department_id)
      : o.action === "crm" ? depts.find((x) => x.kind === "crm") : o.action === "missed_call" ? depts.find((x) => x.kind === "missed_call") : undefined;
    if (d && !want.has(d.id)) want.set(d.id, o.digit);
  }
  const changes = depts.filter((d) => (want.get(d.id) ?? null) !== (d.ivr_key ?? null));
  for (const d of changes) if (d.ivr_key != null) await store.update("departments", d.id, { ivr_key: null });
  for (const d of changes) if (want.has(d.id)) await store.update("departments", d.id, { ivr_key: want.get(d.id)! });

  // 3) the spoken menu, in both languages
  const greeting_en = menuText(input.intro_en, options, "en"), greeting = menuText(input.intro_hi, options, "hi");
  const row = await store.get<{ value: Record<string, unknown> }>("routing_config", "prompts");
  const prompts = { ...(row?.value ?? {}), greeting_en, greeting, menu_intro_en: input.intro_en.trim(), menu_intro: input.intro_hi.trim() };
  if (row) await store.update("routing_config", "prompts", { value: prompts });
  else await store.insert("routing_config", { key: "prompts", value: prompts });
  forgetRoutingConfig();
  return { greeting_en, greeting, spoken: [speakable(greeting_en), speakable(greeting)] };
}

/** A department used by the menu can't be switched off (change the menu first). */
export async function assertNotInMenu(store: Store, departmentId: string) {
  const { options } = await getMenuOptions(store);
  const o = options.find((x) => x.action === "department" && x.department_id === departmentId);
  if (o) throw new AppError(409, "in_use", `Key ${o.digit} of the IVR menu uses this department. Change the menu first.`);
}
