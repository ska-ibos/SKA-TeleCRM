import type { Store } from "../data/types";
import { canCallbackTransfer, currentAgentId } from "./transfer-rules";
import { AppError, badRequest, conflict, isConflict, isStaleWrite, notFound } from "../data/types";
import type { Call, CallSession, CallTransfer, Department, DialResult, RedirectWhy, Reminder, RouteStep, SessionState, TeamMember } from "@/types";
import type { TelephonyProvider } from "../telephony/provider.interface";
import { normalizePhone } from "../utils/phone";
import { isWithinOfficeHours } from "../utils/date";
import { fillOfficeHours } from "../utils/office-hours-text";
import { DEFAULT_CONNECTING_PROMPT, DEFAULT_STICKY_PROMPT, LANGUAGE_KEY, OPERATIONS_LINE, callLanguage, mainLanguage, otherLanguage, promptsFor } from "../constants";
import type { Prompts } from "../constants";
import { getCrmDeskMembers, getDepartmentByKey, getDepartmentMemberIds, isDepartmentMember, loadRoutingConfig } from "./department.service";
import { findAgentByExtension, looksLikeExtension } from "./extension.service";
import { findStickyAgent } from "./sticky-agent.service";
import { findLatestOutboundAgent } from "./missed-call.service";
import { stickyMap } from "../services/sticky-map.service";
import { findLastContact } from "./last-contact.service";
import { menuOptionFor } from "../services/ivr-menu.service";

/** Without a sticky agent, the "you last spoke with …" offer names whoever spoke with the caller in this many days (2026-12-04). */
export const LAST_CONTACT_DAYS = 30;
import { createCallbackReminder, pickCrmDesk } from "./fallback.service";
import { findClientByPhone, identifyCaller } from "../services/client.service";
import { completeCallbackReminders } from "../services/reminder.service";

/**
 * Operations IVR routing engine. Shared by the simulator and real telephony webhooks:
 * the provider only rings phones; every routing decision is made here from CRM data.
 */
export interface EngineCtx { store: Store; provider: TelephonyProvider; now: Date }

interface Loaded { call: Call; session: CallSession }

async function load(ctx: EngineCtx, callId: string): Promise<Loaded> {
  const call = await ctx.store.get<Call>("calls", callId);
  if (!call) throw notFound("Call");
  const [session] = await ctx.store.list<CallSession>("call_sessions", { eq: { call_id: callId } });
  if (!session) throw notFound("Call session");
  return { call, session };
}

function expect(s: CallSession, ...states: SessionState[]) {
  if (!states.includes(s.state)) {
    throw new AppError(409, "invalid_state", `This action is not allowed while the call is in "${s.state}" state`);
  }
}

/**
 * Apply one state transition. The session row is claimed FIRST with compare-and-set on
 * `version`: if another webhook for the same call moved the state machine since we read
 * it, this transition is rejected (409 concurrent_update) and nothing is written - the
 * provider retries against the new state. Only the winner then updates the call row.
 */
async function save(ctx: EngineCtx, l: Loaded, call: Partial<Call>, session: Partial<CallSession>, trail?: string) {
  const context = { ...l.session.context, ...(session.context ?? {}) };
  if (trail) context.trail = [...(l.session.context.trail ?? []), trail].slice(-100);
  try {
    l.session = await ctx.store.update<CallSession>("call_sessions", l.session.id, { ...session, context },
      { expect: { version: l.session.version } });
  } catch (e) {
    if (isStaleWrite(e)) throw new AppError(409, "concurrent_update", "This call was updated by another event at the same time. Please retry.");
    throw e;
  }
  if (Object.keys(call).length) l.call = await ctx.store.update<Call>("calls", l.call.id, call);
}

async function agentOf(ctx: EngineCtx, id: string | null) {
  return id ? ctx.store.get<TeamMember>("team_members", id) : null;
}

/** Re-derive the current step for a call (used for idempotent replays). */
export async function currentStep(ctx: EngineCtx, callId: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  const cfg = await loadRoutingConfig(ctx.store);
  const s = l.session;
  const target = await agentOf(ctx, s.target_agent_id ?? s.offered_agent_id);
  const agent = target ? { id: target.id, name: target.full_name, extension: target.extension ?? null } : null;
  const base = { callId, state: s.state, trail: s.context.trail ?? [], reason: l.call.route_reason ?? "", agent };
  const P = promptsFor(cfg.prompts, callLanguage(cfg.prompts, s.context.language));
  switch (s.state) {
    case "greeting": {
      const offer = pendingOffer(s) ? await agentOf(ctx, s.context.lastOffer!.agentId) : null;
      if (offer) return { ...base, agent: { id: offer.id, name: offer.full_name, extension: offer.extension ?? null }, action: "gather", prompt: lastContactPrompt(cfg.prompts, s.context.language, offer.full_name) };
      return { ...base, action: "gather", prompt: menuPrompt(cfg.prompts, s.context.language) };
    }
    case "sticky_offer": {
      const dept = l.call.department_id ? await ctx.store.get<Department>("departments", l.call.department_id) : null;
      return { ...base, action: "gather_sticky", prompt: stickyPrompt(P.sticky_offer, target!.full_name, dept?.name ?? "") };
    }
    // tell the caller the agent's extension while they are rung, so they can dial it next time
    // when the person asked for was busy, say so first ("Drashti is not available… redirected")
    // on hold (nobody on the CRM desk free): "please stay on the line" instead of the connecting text
    case "dialing": {
      // same-call transfer: always name the colleague (the connecting text needs an extension)
      if (s.context.handover?.started && target && target.id === s.context.handover.toMemberId) {
        return { ...base, action: "dial", prompt: transferPrompt(target.full_name, callLanguage(cfg.prompts, s.context.language)) };
      }
      // redirected to someone without an extension: still name who the call goes to (2026-12-01)
      // (only together with the redirect message: an empty message in Settings keeps it quiet)
      const lang = callLanguage(cfg.prompts, s.context.language);
      const redirected = whyPrompt(P.redirecting, s.context.redirectedFrom, s.context.redirectWhy, lang);
      const next = s.context.hold ? P.hold?.trim() || undefined
        : connectingPrompt(P.connecting, target) ?? (redirected && target ? connectingTo(target.full_name, lang) : undefined);
      const said = [redirected, next].filter(Boolean).join(" ");
      return { ...base, action: "dial", prompt: said || undefined };
    }
    case "connected": return { ...base, action: "connected" };
    // {days} {opens} {closes} follow Settings -> Office hours, so the message always matches them
    case "voicemail": return { ...base, action: "voicemail", prompt: l.call.after_hours
      ? fillOfficeHours(P.after_hours, cfg.office_hours, callLanguage(cfg.prompts, s.context.language))
      : P.voicemail };
    default: return { ...base, action: "hangup" };
  }
}

/**
 * The menu. Before the caller has chosen a language it is in the main language and starts
 * with the language option ("Hindi mein baat karne ke liye 0 dabaiye."); after key 0 it is
 * the other language's menu only.
 * `chosen` = the language the caller switched to (session context), undefined = not switched.
 */
export function menuPrompt(p: Prompts, chosen: "hi" | "en" | undefined): string {
  if (chosen) return promptsFor(p, chosen).greeting;
  return [p.language_option, promptsFor(p, mainLanguage(p)).greeting].map((x) => x?.trim()).filter(Boolean).join(" ");
}

/** "You last spoke with Harsh, press 1" is waiting for the caller's answer (2026-12-02). */
export const pendingOffer = (s: Pick<CallSession, "state" | "context">) => s.state === "greeting" && !!s.context.lastOffer?.agentId && !s.context.lastOffer.done;

/** The last-contact offer; before a language choice it starts with the language option, like the menu. */
export function lastContactPrompt(p: Prompts, chosen: "hi" | "en" | undefined, name: string): string {
  const text = (promptsFor(p, callLanguage(p, chosen)).last_contact || "").replaceAll("{name}", name).replace(/\s+/g, " ").trim();
  return (chosen ? [text] : [p.language_option, text]).map((x) => x?.trim()).filter(Boolean).join(" ");
}

/** The menu alone, without the language option: for every menu after the first prompt of the call (2026-12-04: "press 0 for Hindi" is said once per call). */
export const menuOnly = (p: Prompts, chosen: "hi" | "en" | undefined) => promptsFor(p, callLanguage(p, chosen)).greeting;

/** True when callers are offered the other language on key 0. */
export const languageOffered = (p: Prompts) => !!p.language_option?.trim();

/** "Connecting you to Prachi … extension 13". Nothing is said for agents without an extension. */
/** What the caller hears when an agent hands them over on the same call (2026-11-30). */
export function transferPrompt(name: string, lang: "hi" | "en"): string {
  return lang === "hi"
    ? `कृपया लाइन पर बने रहिए। आपको ${name} से जोड़ा जा रहा है।`
    : `Please stay on the line. We are connecting you to ${name}.`;
}

/** "We are connecting you to Prachi." (2026-12-01) */
export const connectingTo = (name: string, lang: "hi" | "en") =>
  lang === "hi" ? `आपको ${name} से जोड़ा जा रहा है।` : `We are connecting you to ${name}.`;

/**
 * Said when the ringing agent did not pick up and the call moves on to the next person, inside
 * the same Connect (Exotel re-fetches the numbers, so no Greeting plays in between): played as
 * the Connect's start_call_playback when the next person answers (2026-12-01).
 */
export function redirectAnnouncement(from: string | null | undefined, to: string | null, lang: "hi" | "en"): string {
  const who = to ?? (lang === "hi" ? "हमारी टीम" : "our team");
  // Hindi in Devanagari (2026-12-04), so the Hindi voice reads it as Hindi
  if (lang === "hi") return `${from ? `${from} अभी कॉल नहीं ले पाए। ` : ""}आपकी कॉल ${who} को ट्रांसफ़र की जा रही है।`;
  return `${from ? `${from} could not take the call. ` : ""}Your call is being transferred to ${who}.`;
}

export function connectingPrompt(template: string | undefined, agent: Pick<TeamMember, "full_name" | "extension"> | null): string | undefined {
  if (!agent?.extension) return undefined;
  const spoken = agent.extension.split("").join(" "); // "1 3", so TTS reads digits, not "thirteen"
  return (template || DEFAULT_CONNECTING_PROMPT).replaceAll("{name}", agent.full_name).replaceAll("{extension}", spoken);
}

/**
 * Tell the caller what happened (2026-12-04): "Drashti is busy on another call." / "… is not
 * answering right now." / "…'s phone could not be reached.", then that the call is being
 * transferred. Offline / inactive people keep the Settings message ("… is not available …").
 * Nothing when the Settings message is empty (the office turned redirect messages off).
 */
export function whyPrompt(template: string | undefined, name: string | null | undefined, why: RedirectWhy | null | undefined, lang: "hi" | "en"): string | undefined {
  if (!name || !template?.trim()) return undefined;
  if (!why || why === "unavailable") return redirectPrompt(template, name);
  const what = lang === "hi"
    ? { busy: `${name} अभी दूसरी कॉल पर व्यस्त हैं।`, no_answer: `${name} अभी कॉल का जवाब नहीं दे रहे हैं।`, failed: `${name} का फ़ोन अभी नहीं लग रहा है।` }[why]
    : { busy: `${name} is busy on another call.`, no_answer: `${name} is not answering right now.`, failed: `${name}'s phone could not be reached.` }[why];
  return `${what} ${transferTail(lang)}`;
}
export const transferTail = (lang: "hi" | "en") =>
  lang === "hi" ? "आपकी कॉल ट्रांसफ़र की जा रही है। कृपया लाइन पर बने रहिए।" : "Your call is being transferred. Please stay on the line.";

/** "Drashti is not available right now, so your call is being redirected…". Nothing when not redirected or the message is empty. */
export function redirectPrompt(template: string | undefined, name: string | null | undefined): string | undefined {
  const t = template?.trim();
  if (!name || !t) return undefined;
  return t.replaceAll("{name}", name);
}

/** "GST ke liye aapki pichhli baat Hiren se hui thi…". {name} and {department} are filled in. */
export const stickyPrompt = (template: string | undefined, name: string, department: string) =>
  (template || DEFAULT_STICKY_PROMPT).replaceAll("{name}", name).replaceAll("{department}", department).replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------------ */

export async function startInbound(ctx: EngineCtx, p: { from: string; providerCallId?: string | null }): Promise<RouteStep> {
  const phone = normalizePhone(p.from);
  if (!phone) throw badRequest("Caller number is not a valid phone number");
  const findDup = async () => p.providerCallId
    ? (await ctx.store.list<Call>("calls", { eq: { provider: ctx.provider.name, provider_call_id: p.providerCallId }, limit: 1 }))[0]
    : undefined;
  const dup = await findDup();
  if (dup) return resumeExisting(ctx, dup);

  const cfg = await loadRoutingConfig(ctx.store);
  const { client, candidates } = await identifyCaller(ctx.store, phone);
  const afterHours = !isWithinOfficeHours(ctx.now, cfg.office_hours);
  let call: Call;
  try {
    call = await ctx.store.insert<Call>("calls", {
    direction: "inbound", client_id: client?.id ?? null, from_number: phone,
    to_number: process.env.EXOTEL_OPERATIONS_NUMBER || OPERATIONS_LINE,
    status: afterHours ? "missed" : "in_ivr", after_hours: afterHours,
    is_simulated: ctx.provider.isSimulation, provider: ctx.provider.name,
    provider_call_id: p.providerCallId ?? null, started_at: ctx.now.toISOString(),
    route_reason: afterHours ? "Outside office hours" : null,
    });
  } catch (e) {
    // Two "incoming" events for the same provider call raced: the unique index let one win.
    const winner = isConflict(e) ? await findDup() : undefined;
    if (winner) return resumeExisting(ctx, winner);
    throw e;
  }
  const who = client ? `Identified client: ${client.name}`
    : candidates.length > 1 ? `Number matches ${candidates.length} clients - CRM desk to confirm` : "Unknown caller";
  await ensureSession(ctx, call, {
    state: afterHours ? "voicemail" : "greeting",
    context: { trail: [who, afterHours ? "After hours -> after-hours message + voicemail" : "Greeting played"], ...(candidates.length > 1 && { candidateClientIds: candidates }) },
  });
  // the offer must never make Exotel's first step slow (2026-12-04: a slow database pushed it past
  // Exotel's ~5 s limit and calls dropped): at most OFFER_BUDGET_MS, else no offer on this call
  if (!afterHours) {
    const gate = { open: true };
    await Promise.race([
      offerLastContact(ctx, call, cfg, gate).catch(() => undefined),
      new Promise<void>((res) => setTimeout(res, OFFER_BUDGET_MS)),
    ]);
    gate.open = false; // a late lookup must not change the call any more
  }
  if (afterHours) {
    await createCallbackReminder(ctx.store, call, { now: ctx.now, officeHours: cfg.office_hours, source: "after_hours" });
  }
  return currentStep(ctx, call.id);
}

/** Create the IVR session for a call unless it exists (unique call_id makes this race-safe). */
async function ensureSession(ctx: EngineCtx, call: Call, init: { state: SessionState; context: CallSession["context"] }) {
  try {
    await ctx.store.insert<CallSession>("call_sessions", {
      call_id: call.id, state: init.state, attempts: 0, offered_agent_id: null, target_agent_id: null, context: init.context,
    });
  } catch (e) {
    if (!isConflict(e)) throw e;
  }
}

/** Duplicate "incoming" for a known call: replay its current step (repairing a missing session). */
async function resumeExisting(ctx: EngineCtx, call: Call): Promise<RouteStep> {
  const [session] = await ctx.store.list<CallSession>("call_sessions", { eq: { call_id: call.id }, limit: 1 });
  if (!session) await ensureSession(ctx, call, { state: call.after_hours ? "voicemail" : "greeting", context: { trail: ["Session recovered"] } });
  return currentStep(ctx, call.id);
}

/**
 * Before the menu: a caller who spoke with someone in the last sticky_days hears "You last spoke
 * with Harsh. Press 1 to talk to Harsh, press 2 for the other options" (2026-12-02). Only when the
 * message is set (Settings -> IVR messages) and the person can be rung (live: has a mobile number).
 */
/** How long the start of a call may spend finding whom to offer (2026-12-04). */
export const OFFER_BUDGET_MS = 1500;

async function offerLastContact(ctx: EngineCtx, call: Call, cfg: Awaited<ReturnType<typeof loadRoutingConfig>>, gate: { open: boolean } = { open: true }) {
  if (!promptsFor(cfg.prompts, mainLanguage(cfg.prompts)).last_contact?.trim()) return;
  // the caller's sticky agent (2026-12-02: the same person the Sticky Clients page shows);
  // with sticky agents in several departments, the one who spoke with them most recently
  const rows = await stickyMap(ctx.store, {
    now: ctx.now, simulated: call.is_simulated, excludeCallId: call.id,
    ...(call.client_id ? { clientId: call.client_id } : { phone: call.from_number }),
  });
  for (const r of rows.sort((a, b) => (a.answered_at < b.answered_at ? 1 : -1))) {
    const agent = await agentOf(ctx, r.agent_id);
    if (!agent || unreachable(ctx, agent)) continue;
    const l = await load(ctx, call.id);
    if (l.session.state !== "greeting" || !gate.open) return;
    await save(ctx, l, {}, { context: { lastOffer: { agentId: agent.id, departmentId: r.department_id } } },
      `Offered sticky agent ${agent.full_name} (${r.department}, until ${r.expires_at.slice(0, 10)})`);
    return;
  }
  // no sticky agent (2026-12-04): the person they last had a conversation with, either direction
  const hit = await findLastContact(ctx.store, {
    clientId: call.client_id, phone: call.from_number, now: ctx.now, days: LAST_CONTACT_DAYS, simulated: call.is_simulated, excludeCallId: call.id,
  });
  if (!hit || unreachable(ctx, hit.agent)) return;
  const l = await load(ctx, call.id);
  if (l.session.state !== "greeting" || !gate.open) return;
  await save(ctx, l, {}, { context: { lastOffer: { agentId: hit.agent.id, departmentId: null } } },
    `Offered last contact ${hit.agent.full_name} (${hit.at.slice(0, 10)})`);
}

export async function handleInput(ctx: EngineCtx, callId: string, rawDigits: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  expect(l.session, "greeting");
  const cfg = await loadRoutingConfig(ctx.store);
  const digits = (rawDigits ?? "").replace(/[^0-9]/g, "");

  // the "you last spoke with X" offer: 1 = ring X, 0 = other language (offer again),
  // 3-9 = that menu key straight away (callers who know the menu), anything else = the menu
  if (pendingOffer(l.session)) {
    const offered = await agentOf(ctx, l.session.context.lastOffer!.agentId);
    if (digits === LANGUAGE_KEY && languageOffered(cfg.prompts) && !l.session.context.language) {
      const to = otherLanguage(mainLanguage(cfg.prompts));
      await save(ctx, l, {}, { context: { language: to } }, `Key ${LANGUAGE_KEY} -> ${to === "hi" ? "Hindi" : "English"}`);
      return currentStep(ctx, callId);
    }
    if (digits === "1" && offered?.is_active) {
      // the call counts for that department, so answering it renews the sticky agent
      await save(ctx, l, { department_id: l.session.context.lastOffer!.departmentId ?? l.call.department_id }, { context: { lastOffer: { ...l.session.context.lastOffer!, done: true } } });
      return dial(ctx, l, offered, `Caller chose their sticky agent: ${offered.full_name}`, "crm");
    }
    // a department key or an extension (2+ digits) typed during the offer: act on it at once (2026-12-04)
    if (/^[3-9]$/.test(digits) || looksLikeExtension(digits)) {
      await save(ctx, l, {}, { context: { lastOffer: { ...l.session.context.lastOffer!, done: true } } }, `${digits.length > 1 ? "Extension" : "Key"} ${digits} on the last-contact offer -> as from the menu`);
      return handleInput(ctx, callId, digits);
    }
    await save(ctx, l, {}, { context: { lastOffer: { ...l.session.context.lastOffer!, done: true } } },
      digits === "2" ? "Caller chose the menu" : `Input ${digits || "(none)"} on the last-contact offer -> menu`);
    return currentStep(ctx, callId);
  }
  await save(ctx, l, { ivr_input: digits || null }, {}, `Input: ${digits || "(none)"}`);

  // Language key: replay the menu in the other language. Not a wrong key, so no re-prompt is
  // used up. Pressing it again after switching just replays the menu.
  if (digits === LANGUAGE_KEY && languageOffered(cfg.prompts)) {
    if (!l.session.context.language) {
      const to = otherLanguage(mainLanguage(cfg.prompts));
      await save(ctx, l, {}, { context: { language: to } }, `Key ${LANGUAGE_KEY} -> ${to === "hi" ? "Hindi" : "English"}`);
    }
    return currentStep(ctx, callId);
  }

  // Extension (2+ digits)
  if (looksLikeExtension(digits)) {
    const agent = await findAgentByExtension(ctx.store, digits);
    if (agent) return dial(ctx, l, agent, `Extension ${digits} -> ${agent.full_name}`, "crm");
    return invalidInput(ctx, l, cfg.max_reprompts, `Unknown extension ${digits}`);
  }

  if (/^[1-9]$/.test(digits)) {
    const key = Number(digits);
    // what the key does comes from the IVR menu (IVR Menu page, 2026-12-05)
    const opt = await menuOptionFor(ctx.store, key);
    if (!opt) return invalidInput(ctx, l, cfg.max_reprompts, `Key ${key} is not mapped`);
    if (opt.action === "voicemail") return toVoicemail(ctx, l, `Key ${key} (${opt.label}) -> voicemail`);
    if (opt.action === "member") {
      const person = await agentOf(ctx, opt.member_id);
      if (!person) return invalidInput(ctx, l, cfg.max_reprompts, `Key ${key}: the person is no longer in the team`);
      return dial(ctx, l, person, `Key ${key} (${opt.label}) -> ${person.full_name}`, "crm");
    }
    const depts = await ctx.store.list<Department>("departments");
    const dept = opt.action === "department" ? depts.find((d) => d.id === opt.department_id && d.is_active)
      : depts.find((d) => d.kind === opt.action);
    if (opt.action === "department" && !dept) return invalidInput(ctx, l, cfg.max_reprompts, `Key ${key}: the department is no longer active`);
    if (dept) await save(ctx, l, { department_id: dept.id }, {});

    if (opt.action === "crm") return routeToCrm(ctx, l, `Key ${key} -> CRM desk`);

    if (opt.action === "missed_call") {
      const hit = await findLatestOutboundAgent(ctx.store, {
        clientId: l.call.client_id, phone: l.call.from_number, now: ctx.now, simulated: l.call.is_simulated,
        windowDays: cfg.missed_call_window_days,
      });
      if (!hit) return routeToCrm(ctx, l, `Key ${key} -> no outbound history, CRM desk`);
      return dial(ctx, l, hit.agent, `Key ${key} -> latest outbound agent ${hit.agent.full_name}`, "crm");
    }
    if (!dept) return invalidInput(ctx, l, cfg.max_reprompts, `Key ${key} is not mapped`);

    const sticky = await findStickyAgent(ctx.store, {
      clientId: l.call.client_id, phone: l.call.from_number, departmentId: dept.id,
      now: ctx.now, stickyDays: cfg.sticky_days, excludeCallId: l.call.id, simulated: l.call.is_simulated,
    });
    if (!sticky) {
      if (cfg.dept_miss_behavior === "ring_department_group") {
        return ringDepartment(ctx, l, dept.id, `Key ${key} (${dept.name}) -> no valid sticky agent, ringing ${dept.name} team`, []);
      }
      return routeToCrm(ctx, l, `Key ${key} (${dept.name}) -> no valid sticky agent, CRM desk`);
    }
    await save(ctx, l, { route_reason: `Key ${key} (${dept.name}) -> sticky ${sticky.agent.full_name}` },
      { state: "sticky_offer", offered_agent_id: sticky.agent.id },
      `Sticky ${sticky.agent.full_name} valid until ${sticky.expiresAt}`);
    return currentStep(ctx, callId);
  }

  return invalidInput(ctx, l, cfg.max_reprompts, digits ? `Invalid input ${digits}` : "No input");
}

async function invalidInput(ctx: EngineCtx, l: Loaded, maxReprompts: number, why: string): Promise<RouteStep> {
  if (l.session.attempts < maxReprompts) {
    const cfg = await loadRoutingConfig(ctx.store);
    await save(ctx, l, {}, { attempts: l.session.attempts + 1 }, `${why} -> re-prompt`);
    const step = await currentStep(ctx, l.call.id);
    const lang = l.session.context.language;
    return { ...step, prompt: `${promptsFor(cfg.prompts, callLanguage(cfg.prompts, lang)).reprompt} ${menuPrompt(cfg.prompts, lang)}` };
  }
  return routeToCrm(ctx, l, `${why} after re-prompt -> CRM desk`);
}

/**
 * The caller pressed nothing after the menu (or the sticky offer) was played and repeated.
 * Live calls only: Exotel's Gather repeats the prompt itself, then takes its "no input" exit.
 * Goes straight to the CRM desk (then voicemail), like a wrong key after the re-prompts.
 * Any other state is a duplicate/late callback and replays the current step.
 */
export async function handleNoInput(ctx: EngineCtx, callId: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  if (l.session.state !== "greeting" && l.session.state !== "sticky_offer") return currentStep(ctx, callId);
  const why = l.session.state === "sticky_offer" ? "No choice after the sticky offer -> CRM desk"
    : pendingOffer(l.session) ? "No choice after the last-contact offer -> CRM desk" : "No input after the menu -> CRM desk";
  return routeToCrm(ctx, l, why);
}

export async function handleStickyChoice(ctx: EngineCtx, callId: string, digit: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  expect(l.session, "sticky_offer");
  const offered = await agentOf(ctx, l.session.offered_agent_id);
  if (digit === "1" && offered) return dial(ctx, l, offered, `Caller accepted sticky agent ${offered.full_name}`, "crm");
  const name = offered?.full_name ?? "agent";
  return routeToCrm(ctx, l, digit === "2" ? `Caller declined sticky ${name}, chose CRM desk` : `Invalid sticky choice (offered ${name}) -> CRM desk`);
}

/** Live telephony rings the agent's mobile: without a number the agent cannot be reached. */
const unreachable = (ctx: EngineCtx, agent: TeamMember) => !ctx.provider.isSimulation && !agent.phone;

/**
 * Who is rung next when a ring fails. Every failed or unreachable agent is added to `tried`:
 *  - a single agent (extension, sticky, key 2) -> CRM desk members, one after another;
 *  - a department group (dept_miss_behavior = ring_department_group) -> the next free member
 *    of that department, then the CRM desk;
 *  - the CRM desk -> the next free desk member, then voicemail.
 */
/**
 * `redirectedFrom`: the person the caller asked for (extension, sticky agent, key 2) who was
 * busy, offline or unreachable before ringing. The caller is told before the call moves on.
 */
interface DialPlan { fallback: "crm" | "voicemail"; pool?: "crm" | "department"; poolDept?: string | null; tried?: string[]; redirectedFrom?: string }

async function dial(ctx: EngineCtx, l: Loaded, agent: TeamMember, reason: string, plan: DialPlan | "crm" | "voicemail"): Promise<RouteStep> {
  const p: DialPlan = typeof plan === "string" ? { fallback: plan } : plan;
  const tried = p.tried ?? [];
  if (!agent.is_active || agent.status !== "available" || unreachable(ctx, agent)) {
    const why = !agent.is_active ? `${agent.full_name} is inactive`
      : agent.status !== "available" ? `${agent.full_name} is ${agent.status}` : `${agent.full_name} has no phone number in TeleCRM`;
    // only a single requested person counts (not the next member of a CRM desk or department group)
    const redirectedFrom = p.redirectedFrom ?? (p.pool ? undefined : agent.full_name);
    if (!p.redirectedFrom && redirectedFrom) await save(ctx, l, {}, { context: { redirectWhy: agent.is_active && agent.status === "busy" ? "busy" : "unavailable" } });
    return nextAfter(ctx, l, { ...p, tried: [...tried, agent.id], redirectedFrom }, `${reason}; ${why}`);
  }
  await ctx.provider.dialAgent({ callId: l.call.id, agent, reason });
  await save(ctx, l, { routed_agent_id: agent.id, status: "connecting", route_reason: reason },
    { state: "dialing", target_agent_id: agent.id, context: { fallback: p.fallback, pool: p.pool, poolDept: p.poolDept ?? null, tried, redirectedFrom: p.redirectedFrom ?? null } },
    `${reason} (ringing${p.redirectedFrom ? `; caller told ${p.redirectedFrom} is not available` : ""}${agent.extension ? `; caller told extension ${agent.extension}` : ""})`);
  return currentStep(ctx, l.call.id);
}

/** Continue the chain after `plan.tried` failed: same department group first, else the CRM desk. */
async function nextAfter(ctx: EngineCtx, l: Loaded, plan: DialPlan, why: string): Promise<RouteStep> {
  if (plan.pool === "department" && plan.poolDept) return ringDepartment(ctx, l, plan.poolDept, why, plan.tried ?? [], plan.redirectedFrom);
  return routeToCrm(ctx, l, why.includes("CRM") ? why : `${why} -> CRM desk`, plan.tried ?? [], plan.redirectedFrom);
}

/** Free members of a department (active, available, reachable), in a stable order. */
export async function departmentPool(ctx: EngineCtx, departmentId: string, exclude: string[] = []): Promise<TeamMember[]> {
  const ids = new Set(await getDepartmentMemberIds(ctx.store, departmentId));
  return (await ctx.store.list<TeamMember>("team_members", { eq: { is_active: true }, order: { column: "full_name" } }))
    .filter((m) => ids.has(m.id) && !exclude.includes(m.id) && m.status === "available" && !unreachable(ctx, m));
}

async function ringDepartment(ctx: EngineCtx, l: Loaded, departmentId: string, reason: string, tried: string[], redirectedFrom?: string): Promise<RouteStep> {
  const [next] = await departmentPool(ctx, departmentId, tried);
  if (!next) return routeToCrm(ctx, l, `${reason}; no free department member -> CRM desk`, tried, redirectedFrom);
  return dial(ctx, l, next, reason, { fallback: "crm", pool: "department", poolDept: departmentId, tried, redirectedFrom });
}

async function routeToCrm(ctx: EngineCtx, l: Loaded, reason: string, exclude: string[] = [], redirectedFrom?: string): Promise<RouteStep> {
  const desk = await pickCrmDesk(ctx.store, exclude, { requirePhone: !ctx.provider.isSimulation });
  if (!desk) return (await holdQueue(ctx, l, reason, redirectedFrom)) ?? toVoicemail(ctx, l, `${reason}; CRM desk unavailable`);
  return dial(ctx, l, desk, reason.includes("CRM") ? reason : `${reason} -> CRM desk`, { fallback: "voicemail", pool: "crm", tried: exclude, redirectedFrom });
}

/** Most rings while on hold: one per 20 s of the allowed wait (at least 2), so numbers that fail at once cannot loop for long. */
export const holdRingLimit = (maxWaitSec: number) => Math.max(2, Math.ceil(maxWaitSec / 20));

/**
 * Hold queue (2026-11-27). Nobody on the CRM desk is free: instead of voicemail, keep the caller
 * on the line (they hear the hold music while phones ring) and ring the CRM desk members in turn,
 * including those who are Busy - they may be on another call and pick up once it ends. Offline
 * members are never rung. Ends in voicemail after `max_wait_sec` or `holdRingLimit` rings.
 *
 * The same person is never rung twice in a row: Exotel stops re-fetching numbers when two
 * fetches return the same number. So a desk of one person can be held only once that person
 * was not the last one rung.
 * Returns null when the hold queue is off or nobody can be rung (caller goes to voicemail).
 */
async function holdQueue(ctx: EngineCtx, l: Loaded, reason: string, redirectedFrom?: string): Promise<RouteStep | null> {
  const { hold_queue: h } = await loadRoutingConfig(ctx.store);
  if (!h.enabled) return null;
  const c = l.session.context;
  const since = c.hold ? new Date(c.hold.since) : ctx.now;
  const waited = Math.round((ctx.now.getTime() - since.getTime()) / 1000);
  const rings = c.hold?.rings ?? 0;
  if (c.hold && (waited >= h.max_wait_sec || rings >= holdRingLimit(h.max_wait_sec))) {
    return toVoicemail(ctx, l, `${reason}; on hold ${waited} s (${rings} rings), nobody free`);
  }
  const last = l.session.state === "dialing" ? l.session.target_agent_id : null;
  const desk = (await getCrmDeskMembers(ctx.store)).filter((m) => m.status !== "offline" && !unreachable(ctx, m));
  // round robin after the last person rung, free people first
  const start = desk.findIndex((m) => m.id === last);
  // never the agent who handed this call over on the same call (2026-12-01)
  const handedOver = c.handover?.started ? c.handover.fromMemberId : null;
  const order = [...desk.slice(start + 1), ...desk.slice(0, start + 1)].filter((m) => m.id !== last && m.id !== handedOver);
  const next = order.find((m) => m.status === "available") ?? order[0];
  if (!next) return c.hold ? toVoicemail(ctx, l, `${reason}; on hold ${waited} s, nobody else to ring`) : null;

  const why = c.hold ? `${reason}; still on hold (${waited} s)` : `${reason}; nobody on the CRM desk is free -> hold queue (up to ${h.max_wait_sec} s)`;
  await ctx.provider.dialAgent({ callId: l.call.id, agent: next, reason: why });
  await save(ctx, l, { routed_agent_id: next.id, status: "queued", route_reason: why },
    { state: "dialing", target_agent_id: next.id, context: {
      fallback: "voicemail", pool: undefined, poolDept: null, tried: c.tried ?? [],
      redirectedFrom: redirectedFrom ?? c.redirectedFrom ?? null, hold: { since: since.toISOString(), rings: rings + 1 },
    } },
    `${why}: ringing ${next.full_name} (${next.status === "available" ? "free" : next.status}, hold ring ${rings + 1})`);
  return currentStep(ctx, l.call.id);
}

/**
 * Everyone who may ring at once for the current attempt (parallel ringing): the target first,
 * then other free members of the same pool (CRM desk or department group), up to `max`.
 * A single agent (extension / sticky / key 2) is always rung alone.
 */
export async function ringGroup(ctx: EngineCtx, callId: string, max: number): Promise<TeamMember[]> {
  const l = await load(ctx, callId);
  const target = await agentOf(ctx, l.session.target_agent_id);
  if (!target || l.session.state !== "dialing") return [];
  const c = l.session.context;
  if (max <= 1 || !c.pool) return [target];
  const exclude = [...(c.tried ?? []), target.id];
  const others = c.pool === "department" && c.poolDept
    ? await departmentPool(ctx, c.poolDept, exclude)
    : (await getCrmDeskMembers(ctx.store)).filter((m) => !exclude.includes(m.id) && m.status === "available" && !unreachable(ctx, m));
  return [target, ...others].slice(0, max);
}

async function toVoicemail(ctx: EngineCtx, l: Loaded, reason: string): Promise<RouteStep> {
  const cfg = await loadRoutingConfig(ctx.store);
  await save(ctx, l, { status: "missed", route_reason: `${reason} -> voicemail` },
    { state: "voicemail", target_agent_id: null }, `${reason} -> voicemail + callback reminder`);
  await createCallbackReminder(ctx.store, l.call, { now: ctx.now, officeHours: cfg.office_hours, source: "missed" });
  return currentStep(ctx, l.call.id);
}

/**
 * Outcome of a ring. `opts.answeredBy`: with parallel ringing, the member who actually picked up
 * (any member of the rung group). `opts.rung`: everyone rung in this attempt, so none of them is
 * tried again on failure.
 */
export async function handleDialResult(ctx: EngineCtx, callId: string, result: DialResult, opts: { answeredBy?: string | null; rung?: string[] } = {}): Promise<RouteStep> {
  let l = await load(ctx, callId);
  expect(l.session, "dialing");
  const target = await agentOf(ctx, l.session.target_agent_id);
  if (!target) throw notFound("Target agent");
  const h = l.session.context.handover?.started ? l.session.context.handover : null;
  if (result === "answered") {
    const picked = opts.answeredBy && opts.answeredBy !== target.id ? await agentOf(ctx, opts.answeredBy) : null;
    const agent = picked ?? target;
    await save(ctx, l, { status: "answered", answered_agent_id: agent.id, routed_agent_id: agent.id, answered_at: ctx.now.toISOString() },
      { state: "connected", target_agent_id: agent.id }, `${agent.full_name} answered`);
    if (h) await settleHandover(ctx, callId, h, agent.id === h.toMemberId ? "answered" : "no_answer");
    return currentStep(ctx, callId);
  }
  // the colleague of a same-call transfer did not pick up: the transfer failed, the routing goes on
  if (h && target.id === h.toMemberId) await settleHandover(ctx, callId, h, result);
  // a transfer was set up while this phone was still ringing (Exotel doesn't report the pick-up)
  // and this person did not pick up: put the caller through to the colleague chosen now
  // (2026-12-04; it used to be cancelled, and the call went on to the CRM desk instead)
  const waiting = l.session.context.handover && !l.session.context.handover.started ? l.session.context.handover : null;
  if (waiting) {
    const to = await agentOf(ctx, waiting.toMemberId);
    const t = await ctx.store.get<CallTransfer>("call_transfers", waiting.transferId);
    if (to?.is_active && to.id !== target.id && t?.status === "initiated") {
      await save(ctx, l, {}, { context: { handover: { ...waiting, started: true, answeredAt: null }, redirectWhy: result === "busy" ? "busy" : result === "failed" ? "failed" : "no_answer" } },
        `${target.full_name}: ${result.replace("_", " ")} -> transfer to ${to.full_name} goes ahead`);
      return dial(ctx, await load(ctx, callId), to, `Transfer from ${(await agentOf(ctx, waiting.fromMemberId))?.full_name ?? "agent"} -> ${to.full_name} (${target.full_name} did not pick up)`,
        { fallback: "crm", tried: [target.id], redirectedFrom: target.full_name });
    }
    await dropWaitingHandover(ctx, callId, waiting, `${target.full_name} did not answer`);
  }
  // the transfer bookkeeping above saved the session: continue from the fresh state
  if (waiting || (h && target.id === h.toMemberId)) l = await load(ctx, callId);
  const c = l.session.context;
  const tried = [...new Set([...(c.tried ?? []), target.id, ...(opts.rung ?? [])])];
  const names = opts.rung && opts.rung.length > 1 ? `${opts.rung.length} agents` : target.full_name;
  // the caller is told who did not pick up and who they are put through to next (2026-12-01)
  const redirectedFrom = opts.rung && opts.rung.length > 1 ? undefined : target.full_name;
  if (redirectedFrom) await save(ctx, l, {}, { context: { redirectWhy: result === "busy" ? "busy" : result === "failed" ? "failed" : "no_answer" } });
  return nextAfter(ctx, l, { fallback: c.fallback ?? "crm", pool: c.pool, poolDept: c.poolDept, tried, redirectedFrom }, `${names}: ${result.replace("_", " ")}`);
}

/**
 * After a missed ring the call was moved on and Exotel is about to play the Greeting (the
 * redirect message) before ringing the next person (2026-12-01, docs/exotel-integration.md).
 * Marked once per call: later missed rings re-dial inside the Connect as before.
 */
export async function markRedirectAnnounced(ctx: EngineCtx, callId: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  if (l.session.state === "dialing" && !l.session.context.announced) {
    await save(ctx, l, {}, { context: { announced: true } }, "Caller told who the call goes to (message before the next ring)");
  }
  return currentStep(ctx, callId);
}

/**
 * Remember which numbers Exotel was just asked to ring (2026-12-04), or null when the Connect was
 * told to stop. A later Connect's FIRST fetch still carries the previous Connect's
 * DialCallStatus/DialWhomNumber; without this, that left-over "no-answer" was counted against
 * the person about to be rung (Sakshi was skipped and the previous number rang again).
 */
export async function noteDialPending(ctx: EngineCtx, callId: string, numbers: string[] | null): Promise<RouteStep> {
  const l = await load(ctx, callId);
  const same = JSON.stringify(l.session.context.dialPending ?? null) === JSON.stringify(numbers);
  if (!same) await save(ctx, l, {}, { context: { dialPending: numbers } });
  return currentStep(ctx, callId);
}

/* ---------------- same-call transfer (2026-11-30) ---------------- */

/**
 * Transfer during a live inbound Exotel call without calling the client again. The agent clicks
 * Transfer and hangs up; Exotel's flow then goes on for the caller (after the conversation ends)
 * and asks TeleCRM again: the caller hears the connecting message and the colleague rings, on the
 * same call. Needs the extra boxes after the flow's "end" Passthru (docs/exotel-integration.md §4).
 */
export async function handoverCall(
  ctx: EngineCtx, p: { callId: string; fromMemberId: string | null; toMemberId: string; departmentId?: string | null },
) {
  let l = await load(ctx, p.callId);
  if (l.call.direction !== "inbound" || l.call.ended_at || !["dialing", "connected"].includes(l.session.state) || !canCallbackTransfer(l.call)) {
    throw badRequest("Only a live incoming call that is with an agent can be transferred on the same call");
  }
  // choosing someone else while a transfer waits replaces it (2026-12-04; it used to be refused).
  // Checks on the new person come first, so a refused choice leaves the waiting transfer as it is.
  const replacing = l.session.context.handover && !l.session.context.handover.started ? l.session.context.handover : null;
  const to = await agentOf(ctx, p.toMemberId);
  if (!to || !to.is_active) throw notFound("Target agent");
  if (to.id === currentAgentId(l.call)) throw conflict(`The call is already with ${to.full_name}`);
  if (to.status !== "available") throw badRequest(`${to.full_name} is ${to.status} right now. Choose someone who is available.`, { to_member_id: `${to.full_name} is ${to.status}` });
  if (unreachable(ctx, to)) throw badRequest(`Add a mobile number for ${to.full_name} under Team first`, { to_member_id: "No mobile number on the Team page" });
  if (replacing) {
    if (replacing.toMemberId === to.id) throw conflict(`A transfer to ${to.full_name} is already waiting: hang up to put the caller through`);
    await dropWaitingHandover(ctx, p.callId, replacing, `replaced by a transfer to ${to.full_name}`);
    l = await load(ctx, p.callId);
  }
  const from = await agentOf(ctx, p.fromMemberId ?? currentAgentId(l.call));
  const departmentId = p.departmentId ?? l.call.department_id;
  // one transfer in flight per call (unique index): a second click gets a clear 409
  const transfer = await ctx.store.insert<CallTransfer>("call_transfers", {
    call_id: l.call.id, from_member_id: from?.id ?? null, to_member_id: to.id, department_id: departmentId, status: "initiated",
  });
  await save(ctx, l, {}, { context: { handover: { transferId: transfer.id, toMemberId: to.id, fromMemberId: from?.id ?? null, departmentId } } },
    `Transfer ${from?.full_name ?? "?"} -> ${to.full_name}: when ${from?.full_name ?? "the agent"} hangs up, the caller is put through on the same call`);
  return { transfer, step: await currentStep(ctx, l.call.id) };
}

/**
 * Called when the agent's conversation ends (flow "end"): if a same-call transfer is waiting,
 * ring the colleague now and return the dialing step; otherwise null (the call ends as usual).
 */
export async function startHandover(ctx: EngineCtx, callId: string): Promise<RouteStep | null> {
  const l = await load(ctx, callId);
  const h = l.session.context.handover;
  if (!h || h.started || l.call.ended_at || ["ended", "voicemail", "greeting", "sticky_offer"].includes(l.session.state)) return null;
  const t = await ctx.store.get<CallTransfer>("call_transfers", h.transferId);
  if (!t || t.status !== "initiated") return null;
  const to = await agentOf(ctx, h.toMemberId);
  if (!to) return null;
  const first = currentAgentId(l.call);
  await save(ctx, l, {}, { context: { handover: { ...h, started: true, answeredAt: l.call.answered_at ?? null } } });
  // the colleague, else the usual chain (CRM desk, hold queue, voicemail) without the first agent
  return dial(ctx, await load(ctx, callId), to, `Transfer from ${(await agentOf(ctx, h.fromMemberId))?.full_name ?? "agent"} -> ${to.full_name}`,
    { fallback: "crm", tried: first ? [first] : [] });
}

/** Settle the transfer record of a started same-call transfer, once. */
/**
 * Cancel a same-call transfer that never started (2026-12-01): it was set up while the agent's
 * phone was still ringing and that agent never answered, or the call ended before the agent hung
 * up. Before this it stayed "initiated" for good and the call page showed "transfer in progress".
 */
async function dropWaitingHandover(ctx: EngineCtx, callId: string, h: NonNullable<CallSession["context"]["handover"]>, why: string) {
  try {
    await ctx.store.update<CallTransfer>("call_transfers", h.transferId, { status: "failed" }, { expect: { status: "initiated" } });
  } catch (e) { if (!isStaleWrite(e)) throw e; }
  const l = await load(ctx, callId);
  const to = await agentOf(ctx, h.toMemberId);
  await save(ctx, l, {}, { context: { handover: null } }, `Transfer to ${to?.full_name ?? "colleague"} cancelled: ${why}`);
}

async function settleHandover(ctx: EngineCtx, callId: string, h: NonNullable<CallSession["context"]["handover"]>, result: DialResult) {
  const t = await ctx.store.get<CallTransfer>("call_transfers", h.transferId);
  if (!t || t.status !== "initiated") return;
  if (result === "answered") {
    await completeTransfer(ctx, t.id, "answered");
    // keep the time the first agent answered: the call lasted from then, not from the transfer
    if (h.answeredAt) await ctx.store.update<Call>("calls", callId, { answered_at: h.answeredAt });
    return;
  }
  try {
    await ctx.store.update<CallTransfer>("call_transfers", t.id, { status: result }, { expect: { status: "initiated" } });
  } catch (e) { if (!isStaleWrite(e)) throw e; return; }
  const l = await load(ctx, callId);
  const to = await agentOf(ctx, h.toMemberId);
  await save(ctx, l, {}, {}, `Transfer to ${to?.full_name ?? "colleague"} not answered (${result.replace("_", " ")}): routing continues`);
}

export async function leaveVoicemail(ctx: EngineCtx, callId: string, message?: string | null): Promise<RouteStep> {
  const l = await load(ctx, callId);
  expect(l.session, "voicemail");
  const cfg = await loadRoutingConfig(ctx.store);
  const r = await createCallbackReminder(ctx.store, l.call, {
    now: ctx.now, officeHours: cfg.office_hours, source: l.call.after_hours ? "after_hours" : "voicemail", message,
  }) as { id: string; title: string };
  if (message && !r.title.includes("Message:")) {
    await ctx.store.update("reminders", r.id, { title: `${r.title}. Message: ${message.slice(0, 120)}` });
  }
  await save(ctx, l, { status: "voicemail", ended_at: ctx.now.toISOString() }, { state: "ended" }, "Voicemail recorded, call ended");
  return currentStep(ctx, callId);
}

export async function hangup(ctx: EngineCtx, callId: string): Promise<RouteStep> {
  const l = await load(ctx, callId);
  if (l.session.state === "ended") return currentStep(ctx, callId);
  const end = ctx.now.toISOString();
  const h = l.session.context.handover;
  if (h?.started && l.session.state === "dialing" && h.answeredAt) {
    // the caller (or the line) ended while the colleague rang: the call itself was answered
    // by the first agent; the transfer failed and the colleague gets a callback reminder
    await settleHandover(ctx, callId, h, "no_answer");
    const fresh = await load(ctx, callId);
    const dur = Math.max(0, Math.round((ctx.now.getTime() - new Date(h.answeredAt).getTime()) / 1000));
    await save(ctx, fresh, { status: "completed", ended_at: end, duration_sec: dur, answered_at: h.answeredAt, ...(h.fromMemberId && { answered_agent_id: h.fromMemberId, routed_agent_id: h.fromMemberId }) },
      { state: "ended" }, "Caller hung up while the transfer rang");
    const to = await agentOf(ctx, h.toMemberId);
    await ctx.store.insert<Reminder>("reminders", {
      title: `Transfer not completed: call ${l.call.from_number} back`.slice(0, 200), due_at: end,
      client_id: l.call.client_id, call_id: callId, assigned_to: to?.id ?? null, status: "pending", source: "missed",
    }).catch((e) => { if (!isConflict(e)) throw e; });
    return currentStep(ctx, callId);
  }
  if (h && !h.started) {
    // a transfer was waiting for the agent to hang up, but the call ended first (2026-12-01)
    await dropWaitingHandover(ctx, callId, h, "the call ended first");
    return hangup(ctx, callId);
  }
  if (l.session.state === "connected") {
    const dur = Math.max(0, Math.round((ctx.now.getTime() - new Date(l.call.answered_at!).getTime()) / 1000));
    await save(ctx, l, { status: "completed", ended_at: end, duration_sec: dur }, { state: "ended" }, "Call completed");
  } else {
    if (l.session.state !== "voicemail") {
      const cfg = await loadRoutingConfig(ctx.store);
      await createCallbackReminder(ctx.store, l.call, { now: ctx.now, officeHours: cfg.office_hours, source: "missed" });
    }
    await save(ctx, l, { status: l.call.status === "voicemail" ? "voicemail" : "missed", ended_at: end }, { state: "ended" }, "Caller hung up");
  }
  return currentStep(ctx, callId);
}

/* ---------------- transfers (seed sticky) ---------------- */

export async function transferCall(
  ctx: EngineCtx, p: { callId: string; fromMemberId: string | null; toMemberId: string; departmentId?: string | null; result?: DialResult },
) {
  const l = await load(ctx, p.callId);
  expect(l.session, "connected");
  if (l.call.answered_agent_id === p.toMemberId) throw conflict("Call is already with this agent");
  const to = await agentOf(ctx, p.toMemberId);
  if (!to || !to.is_active) throw notFound("Target agent");
  const from = await agentOf(ctx, p.fromMemberId ?? l.call.answered_agent_id);
  const departmentId = p.departmentId ?? l.call.department_id;
  const transfer = await ctx.store.insert<CallTransfer>("call_transfers", {
    call_id: l.call.id, from_member_id: from?.id ?? null, to_member_id: to.id, department_id: departmentId, status: "initiated",
  });
  if (to.status !== "available") return completeTransfer(ctx, transfer.id, "busy");
  await ctx.provider.transfer({ callId: l.call.id, from, to });
  await save(ctx, l, {}, {}, `Transfer ${from?.full_name ?? "?"} -> ${to.full_name} initiated`);
  return p.result ? completeTransfer(ctx, transfer.id, p.result) : { transfer, step: await currentStep(ctx, l.call.id) };
}

export async function completeTransfer(ctx: EngineCtx, transferId: string, result: DialResult) {
  const t = await ctx.store.get<CallTransfer>("call_transfers", transferId);
  if (!t) throw notFound("Transfer");
  // outbound calls (and calls from before sessions existed) have no IVR session: no trail, no step
  const stepOf = async () => (await sessionFor(ctx, t.call_id)) ? currentStep(ctx, t.call_id) : null;
  if (t.status !== "initiated") return { transfer: t, step: await stepOf() };
  const call = await ctx.store.get<Call>("calls", t.call_id);
  if (!call) throw notFound("Call");
  const session = await sessionFor(ctx, t.call_id);
  const record = async (patch: Partial<Call>, trail: string) => {
    if (session) return save(ctx, { call, session }, patch, {}, trail);
    if (Object.keys(patch).length) await ctx.store.update<Call>("calls", call.id, patch);
  };
  const to = (await agentOf(ctx, t.to_member_id))!;
  let transfer: CallTransfer;
  try {
    transfer = await ctx.store.update<CallTransfer>("call_transfers", t.id, { status: result }, { expect: { status: "initiated" } });
  } catch (e) {
    if (!isStaleWrite(e)) throw e; // a duplicate callback already completed it
    return { transfer: (await ctx.store.get<CallTransfer>("call_transfers", t.id))!, step: await stepOf() };
  }
  const viaCallback = !!t.callback_call_id;
  if (result === "answered") {
    const seeds = t.department_id ? await isDepartmentMember(ctx.store, t.department_id, to.id) : false;
    // the call now belongs to the colleague (this is what seeds the sticky agent). A call-back
    // keeps the original answer time: the first agent really talked to the caller until then.
    await record(
      { answered_agent_id: to.id, routed_agent_id: to.id, department_id: t.department_id, ...(!viaCallback && { answered_at: ctx.now.toISOString() }) },
      viaCallback ? `Call-back transfer: ${to.full_name} reached the client${seeds ? " (sticky seeded)" : ""}`
        : `Transfer answered by ${to.full_name}${seeds ? " (sticky seeded)" : ""}`);
  } else {
    await record({}, viaCallback ? `Call-back transfer: ${to.full_name} could not reach the client (${result.replace("_", " ")}) - call the client back yourself`
      : `Transfer to ${to.full_name} failed (${result}); caller stays with current agent`);
  }
  return { transfer, step: await stepOf() };
}

async function sessionFor(ctx: EngineCtx, callId: string): Promise<CallSession | null> {
  const [s] = await ctx.store.list<CallSession>("call_sessions", { eq: { call_id: callId }, limit: 1 });
  return s ?? null;
}

/**
 * "Call back from colleague" (2026-11-27): hand a live call to another agent without a transfer
 * API. The agent tells the caller "<colleague> will call you right back" and hangs up; TeleCRM
 * places a click-to-call that rings the colleague's mobile first, then the client. When the
 * client answers, the transfer is marked answered (see settleCallbackTransfer) and the call
 * belongs to the colleague, which seeds their sticky agent for the department.
 * `result` (simulation only) is the simulated outcome of the call-back.
 */
export async function callbackTransfer(
  ctx: EngineCtx, p: { callId: string; fromMemberId: string | null; toMemberId: string; departmentId?: string | null; result?: DialResult },
) {
  const call = await ctx.store.get<Call>("calls", p.callId);
  if (!call) throw notFound("Call");
  // a live Exotel call has no answered_at until it ends, so "put through and not ended" counts too
  if (!canCallbackTransfer(call)) throw badRequest(call.ended_at ? "This call has ended, so it cannot be transferred. Use Call now to reach the client again." : "Only a call that is with an agent can be transferred");
  const to = await agentOf(ctx, p.toMemberId);
  if (!to || !to.is_active) throw notFound("Target agent");
  if (to.id === currentAgentId(call)) throw conflict(`The call is already with ${to.full_name}`);
  if (to.status !== "available") throw badRequest(`${to.full_name} is ${to.status} right now. Choose someone who is available.`, { to_member_id: `${to.full_name} is ${to.status}` });
  if (unreachable(ctx, to)) throw badRequest(`Add a mobile number for ${to.full_name} under Team first: Exotel rings them before the client`, { to_member_id: "No mobile number on the Team page" });
  const clientNumber = call.direction === "inbound" ? call.from_number : call.to_number;
  const from = await agentOf(ctx, p.fromMemberId ?? currentAgentId(call));
  // one transfer in flight per call (unique index): a second click gets a clear 409
  const transfer = await ctx.store.insert<CallTransfer>("call_transfers", {
    call_id: call.id, from_member_id: from?.id ?? null, to_member_id: to.id, department_id: p.departmentId ?? call.department_id, status: "initiated",
  });
  // client first (2026-11-30): the client hears "connecting you to <colleague>", then the colleague rings
  const clientFirst = !p.result && !!ctx.provider.clientFirstTransfers?.();
  let callback: Call;
  try {
    callback = await placeOutbound(ctx, { agentId: to.id, to: clientNumber, clientFirst });
  } catch (e) {
    await ctx.store.update<CallTransfer>("call_transfers", transfer.id, { status: "failed" });
    throw e;
  }
  callback = await ctx.store.update<Call>("calls", callback.id, {
    route_reason: clientFirst
      ? `Call-back transfer from ${from?.full_name ?? "the IVR"} (${CLIENT_FIRST}: the client hears "connecting you to ${to.full_name}", then ${to.full_name} rings)`
      : `Call-back transfer from ${from?.full_name ?? "the IVR"} (${to.full_name} rings first, then the client)`,
    // keep the caller's client even when the number is shared by several clients
    ...(call.client_id && { client_id: call.client_id }),
    ...((p.departmentId ?? call.department_id) && { department_id: p.departmentId ?? call.department_id }),
  });
  await ctx.store.update<CallTransfer>("call_transfers", transfer.id, { callback_call_id: callback.id });
  const session = await sessionFor(ctx, call.id);
  if (session) await save(ctx, { call, session }, {}, {}, clientFirst
    ? `Call-back transfer ${from?.full_name ?? "?"} -> ${to.full_name}: calling the client, then ${to.full_name}`
    : `Call-back transfer ${from?.full_name ?? "?"} -> ${to.full_name}: ringing ${to.full_name}, then the client`);
  if (p.result) {
    callback = await completeOutbound(ctx, callback.id, p.result);
    if (p.result !== "answered") callback = await endOutbound(ctx, callback.id);
  }
  return { transfer: (await ctx.store.get<CallTransfer>("call_transfers", transfer.id))!, callback };
}

/** Marks a client-first transfer call-back in route_reason (the Exotel flow and status callback read it). */
export const CLIENT_FIRST = "client first";
export const isClientFirstLeg = (call: Pick<Call, "direction" | "route_reason">) =>
  call.direction === "outbound" && !!call.route_reason?.startsWith("Call-back transfer") && call.route_reason.includes(`(${CLIENT_FIRST}:`);

/**
 * A client-first transfer: the colleague did not pick up after the client heard "connecting you".
 * Settles the transfer as not answered and leaves a callback reminder with the colleague.
 */
export async function clientFirstFailed(ctx: EngineCtx, callId: string, result: DialResult) {
  const before = await ctx.store.get<Call>("calls", callId);
  if (!before || before.status !== "connecting") return before;
  const call = await completeOutbound(ctx, callId, result);
  const colleague = await agentOf(ctx, call.initiated_by);
  const existing = (await ctx.store.list<Reminder>("reminders", { eq: { call_id: callId } })).find((r) => r.source !== "manual");
  if (!existing) {
    await ctx.store.insert<Reminder>("reminders", {
      title: `Transfer not answered: call ${call.to_number} back${colleague ? ` (was transferred to ${colleague.full_name})` : ""}`.slice(0, 200),
      due_at: ctx.now.toISOString(), client_id: call.client_id, call_id: callId,
      assigned_to: colleague?.id ?? null, status: "pending", source: "missed",
    }).catch((e) => { if (!isConflict(e)) throw e; }); // a parallel callback created it first
  }
  return call;
}

/** The call-back of a "Call back from colleague" transfer ended or was answered: settle that transfer once. */
async function settleCallbackTransfer(ctx: EngineCtx, callback: Call, result: DialResult) {
  const [t] = await ctx.store.list<CallTransfer>("call_transfers", { eq: { callback_call_id: callback.id, status: "initiated" }, limit: 1 });
  if (t) await completeTransfer(ctx, t.id, result);
}

/* ---------------- outbound (feeds missed-call routing) ---------------- */

export async function placeOutbound(ctx: EngineCtx, p: { agentId: string; to: string; result?: DialResult; clientFirst?: boolean }) {
  const agent = await agentOf(ctx, p.agentId);
  if (!agent || !agent.is_active) throw notFound("Agent");
  if (unreachable(ctx, agent)) throw badRequest(`Add a mobile number for ${agent.full_name} under Team first - Exotel rings the agent before the client`);
  const phone = normalizePhone(p.to);
  if (!phone) throw badRequest("Destination is not a valid phone number");
  const client = await findClientByPhone(ctx.store, phone);
  let call = await ctx.store.insert<Call>("calls", {
    direction: "outbound", client_id: client?.id ?? null,
    from_number: process.env.EXOTEL_OPERATIONS_NUMBER || OPERATIONS_LINE, to_number: phone,
    status: "connecting", initiated_by: agent.id, routed_agent_id: agent.id,
    is_simulated: ctx.provider.isSimulation, provider: ctx.provider.name, started_at: ctx.now.toISOString(),
    route_reason: `Outbound by ${agent.full_name}`,
  });
  let providerCallId: string | null;
  try {
    ({ providerCallId } = await ctx.provider.placeOutbound({ callId: call.id, agent, to: phone, clientFirst: p.clientFirst }));
  } catch (e) {
    // the provider refused the call (credentials, trial limits, KYC...): keep the row, but closed as failed
    await ctx.store.update<Call>("calls", call.id, {
      status: "failed", ended_at: ctx.now.toISOString(),
      route_reason: `Outbound by ${agent.full_name}; provider error: ${(e as Error).message}`.slice(0, 1000),
    });
    throw e instanceof AppError ? e : new AppError(502, "provider_error", `The call could not be placed: ${(e as Error).message}`);
  }
  call = await ctx.store.update<Call>("calls", call.id, { provider_call_id: providerCallId });
  if (p.result) call = await completeOutbound(ctx, call.id, p.result);
  return call;
}

export async function completeOutbound(ctx: EngineCtx, callId: string, result: DialResult) {
  const call = await ctx.store.get<Call>("calls", callId);
  if (!call) throw notFound("Call");
  if (call.status !== "connecting") return call;
  const now = ctx.now.toISOString();
  try {
    const updated = await ctx.store.update<Call>("calls", callId, result === "answered"
      ? { status: "answered", answered_agent_id: call.initiated_by, answered_at: now }
      : { status: result, ended_at: now }, { expect: { status: "connecting" } });
    // a "Call now" from a reminder that the client picked up closes that reminder
    // never fails the call: a database without migration 20261126000002 just skips this
    if (result === "answered") await completeCallbackReminders(ctx.store, updated).catch((e) => console.error("[reminders] auto-close failed:", (e as Error).message));
    // a "Call back from colleague" transfer: settle it (a database without migration 20261127000002 skips this)
    await settleCallbackTransfer(ctx, updated, result).catch((e) => console.error("[transfer] call-back settle failed:", (e as Error).message));
    return updated;
  } catch (e) {
    if (!isStaleWrite(e)) throw e; // duplicate/late callback: keep the first outcome
    return (await ctx.store.get<Call>("calls", callId))!;
  }
}

/** Outbound hangup: close the call once (answered -> completed with duration; else keep the failure status). */
export async function endOutbound(ctx: EngineCtx, callId: string) {
  const call = await ctx.store.get<Call>("calls", callId);
  if (!call) throw notFound("Call");
  if (call.ended_at) return call;
  const end = ctx.now.getTime() < new Date(call.started_at).getTime() ? call.started_at : ctx.now.toISOString();
  const answered = call.answered_at != null;
  const patch: Partial<Call> = {
    ended_at: end,
    status: answered ? "completed" : call.status === "connecting" ? "no_answer" : call.status,
    duration_sec: answered ? Math.max(0, Math.round((new Date(end).getTime() - new Date(call.answered_at!).getTime()) / 1000)) : null,
  };
  try {
    return await ctx.store.update<Call>("calls", callId, patch, { expect: { ended_at: null } });
  } catch (e) {
    if (!isStaleWrite(e)) throw e;
    return (await ctx.store.get<Call>("calls", callId))!;
  }
}
