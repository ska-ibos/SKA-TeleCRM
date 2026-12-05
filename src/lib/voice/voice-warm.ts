import type { Store } from "../data/types";
import type { Call, Client, Department, DepartmentMember, TeamMember } from "@/types";
import { loadRoutingConfig } from "../routing/department.service";
import { callLanguage, mainLanguage, otherLanguage, promptsFor, type CallLanguage } from "../constants";
import { connectingPrompt, connectingTo, languageOffered, lastContactPrompt, menuOnly, menuPrompt, redirectAnnouncement, redirectPrompt, stickyPrompt, transferPrompt, whyPrompt } from "../routing/routing.engine";
import { fillOfficeHours } from "../utils/office-hours-text";
import { goodbyeText, splitSentences, stayOnTheLine } from "../telephony/exotel.flow";
import { speakable } from "../utils/speech";
import { makeClips, prejoin, storageClips, voiceMode, type ClipStore } from "./voice.service";

/**
 * The sentences callers hear most, so their clips are ready before a call needs them
 * (2026-12-02): recording notice, menu (first time, after 0, after a wrong key), re-prompt,
 * and for every active member with a mobile the "you last spoke with …" and per-department
 * sticky offers, in each language callers can choose. Must match what Flow.gather asks for.
 */
export async function voiceTexts(store: Store): Promise<string[]> {
  const cfg = await loadRoutingConfig(store);
  const main = mainLanguage(cfg.prompts);
  const langs: CallLanguage[] = languageOffered(cfg.prompts) ? [main, otherLanguage(main)] : [main];
  const [team, depts, links] = await Promise.all([
    store.list<TeamMember>("team_members", { eq: { is_active: true } }),
    store.list<Department>("departments", { eq: { kind: "department", is_active: true } }),
    store.list<DepartmentMember>("department_members"),
  ]);
  const people = team.filter((m) => m.phone);
  const out: string[] = [menuPrompt(cfg.prompts, undefined)];
  // the Greeting messages, said by the "say" step one sentence per clip (2026-12-04)
  const say: string[] = [];
  for (const lang of langs) {
    const P = promptsFor(cfg.prompts, callLanguage(cfg.prompts, lang));
    const chosen = lang === main ? undefined : lang;
    out.push(P.recording_notice, P.reprompt, menuPrompt(cfg.prompts, lang), menuOnly(cfg.prompts, chosen));
    say.push(P.hold, P.voicemail, fillOfficeHours(P.after_hours, cfg.office_hours, lang), goodbyeText(lang), stayOnTheLine(lang));
    for (const m of people) {
      if (P.last_contact?.trim()) out.push(lastContactPrompt(cfg.prompts, chosen, m.full_name));
      for (const d of depts) if (links.some((l) => l.department_id === d.id && l.team_member_id === m.id)) out.push(stickyPrompt(P.sticky_offer, m.full_name, d.name));
      say.push(connectingPrompt(P.connecting, m) ?? "", redirectPrompt(P.redirecting, m.full_name) ?? "", connectingTo(m.full_name, lang), transferPrompt(m.full_name, lang));
      for (const why of ["busy", "no_answer", "failed"] as const) say.push(whyPrompt(P.redirecting, m.full_name, why, lang) ?? "");
      say.push(redirectAnnouncement(m.full_name, m.full_name, lang), redirectAnnouncement(null, null, lang)); // the Connect announcement
    }
  }
  // welcome by name for clients who called in the last 30 days (2026-12-04), in the main language
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const recent = await store.list<Call>("calls", { eq: { direction: "inbound", is_simulated: false }, notNull: ["client_id"], gte: { started_at: since }, order: { column: "started_at", ascending: false }, limit: 500 });
  const ids = [...new Set(recent.map((c) => c.client_id!))].slice(0, 200);
  const clients = ids.length ? await store.list<Client>("clients", { in: { id: ids } }) : [];
  const welcomeTpl = promptsFor(cfg.prompts, main).known_caller;
  if (welcomeTpl?.trim()) for (const c of clients) out.push(welcomeTpl.replaceAll("{name}", c.name));
  const sentences = say.flatMap((t) => splitSentences(speakable(t?.trim() ?? "")));
  return [...new Set([...out.map((t) => speakable(t?.trim() ?? "")), ...sentences].filter(Boolean))];
}

/**
 * The menu prompts that are several sentences long, as the Gather asks for them (2026-12-04):
 * menu after the offer, menu after 0, re-prompt + menu, and for unknown callers the recording
 * notice + menu / + each person's offer. Prepared as whole files (prejoin).
 */
export async function voicePrompts(store: Store): Promise<string[][]> {
  const cfg = await loadRoutingConfig(store);
  const main = mainLanguage(cfg.prompts);
  const langs: CallLanguage[] = languageOffered(cfg.prompts) ? [main, otherLanguage(main)] : [main];
  const team = (await store.list<TeamMember>("team_members", { eq: { is_active: true } })).filter((m) => m.phone);
  const out: string[][] = [];
  for (const lang of langs) {
    const chosen = lang === main ? undefined : lang;
    const P = promptsFor(cfg.prompts, callLanguage(cfg.prompts, lang));
    const menu = menuOnly(cfg.prompts, chosen);
    out.push([P.reprompt, menu]);
    if (!chosen) {
      out.push([P.recording_notice, menuPrompt(cfg.prompts, undefined)]); // also the emergency menu (fallbackGather)
      if (P.last_contact?.trim()) for (const m of team) out.push([P.recording_notice, lastContactPrompt(cfg.prompts, undefined, m.full_name)]);
    }
  }
  return out.map((parts) => parts.map((t) => speakable(t?.trim() ?? "")).filter(Boolean));
}

/** One warm-up run (background job): makes up to `limit` missing clips. */
export async function warmVoice(store: Store, opts: { limit?: number; clips?: ClipStore; speak?: (t: string) => Promise<Buffer> } = {}) {
  if (!opts.clips && voiceMode() === "off") return { skipped: "natural voice is off" };
  const texts = await voiceTexts(store);
  const clips = opts.clips ?? await storageClips();
  const r = await makeClips(clips, texts, { limit: opts.limit ?? 40, speak: opts.speak });
  const joined = await prejoin(clips, await voicePrompts(store)).catch(() => 0);
  return { texts: texts.length, ...r, ...(joined ? { joined } : {}) };
}
