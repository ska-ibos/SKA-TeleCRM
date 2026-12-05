import { z } from "zod";
import { normalizePhone } from "../utils/phone";
import { isoRangeIssues } from "../utils/date-range";
import { DEFAULT_CONNECTING_PROMPT, DEFAULT_ENGLISH_PROMPTS, DEFAULT_HOLD_PROMPT, DEFAULT_LANGUAGE_OPTION, DEFAULT_KNOWN_CALLER_PROMPT, DEFAULT_RECORDING_NOTICE, DEFAULT_REDIRECTING_PROMPT, DEFAULT_ROUTING_CONFIG, DEFAULT_STICKY_PROMPT, type PromptKey } from "../constants";

const trimmed = (min: number, max: number, label: string) =>
  z.string({ error: `${label} is required` }).trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`);
const optionalText = (max: number) =>
  z.string().trim().max(max, `Must be at most ${max} characters`).optional().nullable()
    .transform((v) => (v ? v : null));
const optionalPattern = (max: number, re: RegExp, msg: string) =>
  z.string().trim().max(max, `Must be at most ${max} characters`).optional().nullable()
    .transform((v) => (v ? v.replace(/\s+/g, " ") : null))
    .refine((v) => v === null || re.test(v), msg);
const safeName = (label: string) =>
  trimmed(2, 120, label).regex(/^[\p{L}\p{M}0-9 .,'&()\-/]+$/u, `${label} contains invalid characters`);

export const uuid = z.uuid("Invalid id");
export const phoneSchema = z.string({ error: "Phone number is required" }).trim().min(1, "Phone number is required")
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid phone number (e.g. 98765 43210 or +91 98765 43210)" });
      return z.NEVER;
    }
    return n;
  });
const email = z.string().trim().toLowerCase().max(254).email("Enter a valid email address").optional().nullable()
  .or(z.literal("").transform(() => null)).transform((v) => v || null);

export const clientSchema = z.object({
  name: safeName("Client name"),
  company: optionalPattern(120, /^[\p{L}\p{M}0-9 .,'&()\-/@+#]+$/u, "Company contains invalid characters"),
  email,
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN must look like ABCDE1234F").optional().nullable()
    .or(z.literal("").transform(() => null)).transform((v) => v || null),
  gstin: z.string().trim().toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "GSTIN must be 15 characters, e.g. 27ABCDE1234F1Z5")
    .optional().nullable().or(z.literal("").transform(() => null)).transform((v) => v || null),
  city: optionalPattern(80, /^[\p{L}\p{M} .'\-()]+$/u, "City may only contain letters, spaces and . ' - ( )"),
  status: z.enum(["active", "inactive", "prospect"]).default("active"),
});
export const clientCreateSchema = clientSchema.extend({
  phones: z.array(z.object({ phone: phoneSchema, label: z.enum(["mobile", "office", "home", "other"]).default("mobile") }))
    .min(1, "Add at least one phone number").max(10, "At most 10 phone numbers")
    .refine((a) => new Set(a.map((p) => p.phone)).size === a.length, "Duplicate phone numbers"),
});
export const phoneCreateSchema = z.object({
  client_id: uuid, phone: phoneSchema,
  label: z.enum(["mobile", "office", "home", "other"]).default("mobile"),
  is_primary: z.boolean().default(false),
});

export const teamMemberSchema = z.object({
  /** SKA OS employee to link (Supabase mode). The login is taken from the employee record. */
  employee_id: uuid.nullish(), // no default: an omitted key must not unlink on PATCH
  full_name: safeName("Full name").max(80),
  email,
  phone: z.union([phoneSchema, z.literal("").transform(() => null), z.null()]).optional().transform((v) => v ?? null),
  role: z.enum(["admin", "crm_desk", "manager", "agent"]),
  status: z.enum(["available", "busy", "offline"]).default("offline"),
  is_crm_desk: z.boolean().default(false),
  is_active: z.boolean().default(true),
});
/**
 * PATCH body: only the keys that are sent change. Built without defaults on purpose -
 * `teamMemberSchema.partial()` would still fill `status: "offline"`, `is_active: true`, ...
 * and silently reset (or re-activate) the member.
 */
export const teamMemberPatchSchema = z.object({
  employee_id: uuid.nullish(),
  full_name: safeName("Full name").max(80).optional(),
  email: z.string().trim().toLowerCase().max(254).email("Enter a valid email address").nullable().optional()
    .or(z.literal("").transform(() => null)),
  phone: z.union([phoneSchema, z.literal("").transform(() => null), z.null()]).optional(),
  role: z.enum(["admin", "crm_desk", "manager", "agent"]).optional(),
  status: z.enum(["available", "busy", "offline"]).optional(),
  is_crm_desk: z.boolean().optional(),
  is_active: z.boolean().optional(),
});
/** Optional on team create/update: the member's departments (IVR keys 3-9). Omitted = unchanged. */
export const memberDepartmentsSchema = z.object({
  department_ids: z.array(uuid).max(20, "At most 20 departments")
    .refine((a) => new Set(a).size === a.length, "Duplicate departments").optional(),
});
export const extensionSchema = z.object({
  team_member_id: uuid,
  extension: z.union([
    z.string().trim().regex(/^[0-9]{2,6}$/, "Extension must be 2–6 digits (single digits are reserved for IVR keys)"),
    z.literal("").transform(() => null), z.null(),
  ]),
});
export const statusSchema = z.object({ id: uuid, status: z.enum(["available", "busy", "offline"]) });

export const departmentSchema = z.object({
  name: trimmed(2, 60, "Department name"),
  description: optionalText(300),
  is_active: z.boolean().default(true),
});
export const departmentMembersSchema = z.object({ department_id: uuid, member_ids: z.array(uuid).max(50) });

/** A note belongs to a client, a call, or both (call-only = caller not linked to a client yet). */
export const noteSchema = z.object({ client_id: uuid.optional().nullable(), call_id: uuid.optional().nullable(), body: trimmed(1, 5000, "Note") })
  .refine((n) => n.client_id || n.call_id, { message: "A note needs a client or a call", path: ["client_id"] });
export const tagSchema = z.object({
  name: trimmed(1, 40, "Tag name").regex(/^[\p{L}0-9 _\-]+$/u, "Tag may only contain letters, numbers, spaces, - and _"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colour must be a hex value like #6366f1").default("#6366f1"),
});
export const clientTagSchema = z.object({ client_id: uuid, tag_id: uuid });

export const reminderSchema = z.object({
  title: trimmed(2, 200, "Title"),
  due_at: z.iso.datetime({ offset: true, error: "Enter a valid due date/time" })
    .refine((v) => Date.parse(v) < Date.now() + 366 * 86400_000, "Due date must be within the next year"),
  client_id: uuid.optional().nullable(),
  call_id: uuid.optional().nullable(),
  assigned_to: uuid.optional().nullable(),
  /** The number Call now dials (2026-11-30): typed or picked; empty = the call's or client's number. */
  phone: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), phoneSchema.nullable().optional()),
  /** omitted = the database default ("both": in the app, and on WhatsApp when it is set up) */
  notify_via: z.enum(["in_app", "whatsapp", "both"]).optional(),
});
export const reminderUpdateSchema = z.object({
  id: uuid, status: z.enum(["pending", "done", "cancelled"]).optional(),
  title: trimmed(2, 200, "Title").optional(),
  due_at: z.iso.datetime({ offset: true }).optional(),
  assigned_to: uuid.optional().nullable(),
});

/**
 * The rules for one language's caller messages. `label` is appended to field names in
 * errors (" (English)"); `d` gives defaults for settings saved before a field existed.
 */
function promptRules(label: string, d: Partial<Record<PromptKey, string>>) {
  const opt = (schema: z.ZodType<string, string>, k: PromptKey): z.ZodType<string, string | undefined> => (d[k] !== undefined ? schema.default(d[k]!) : schema);
  const only = (allowed: string[]) => (v: string) => !(v.match(/{[^}]*}/g) ?? []).some((x) => !allowed.includes(x));
  const allowedMsg = (allowed: string[]) => `Only ${allowed.join(" and ")} can be used`;
  return {
    greeting: opt(trimmed(10, 1000, `Greeting${label}`), "greeting"),
    reprompt: opt(trimmed(5, 500, `Re-prompt${label}`), "reprompt"),
    after_hours: opt(trimmed(10, 1000, `After-hours message${label}`)
      .refine(only(["{days}", "{opens}", "{closes}"]), allowedMsg(["{days}", "{opens}", "{closes}"])), "after_hours"),
    connecting: opt(trimmed(10, 300, `Connecting announcement${label}`)
      .refine((v) => v.includes("{extension}"), "Include {extension} so the caller hears the number")
      .refine(only(["{name}", "{extension}"]), allowedMsg(["{name}", "{extension}"])), "connecting"),
    known_caller: opt(z.string().trim().max(200, "Must be at most 200 characters")
      .refine(only(["{name}"]), "Only {name} can be used"), "known_caller"),
    recording_notice: opt(z.string().trim().max(300, "Must be at most 300 characters"), "recording_notice"),
    last_contact: opt(z.string().trim().max(300, "Must be at most 300 characters")
      .refine((v) => !v || v.includes("{name}"), "Include {name} so the caller hears who it is, or leave it empty to turn this off")
      .refine(only(["{name}"]), "Only {name} can be used"), "last_contact"),
    sticky_offer: opt(trimmed(10, 300, `Sticky-agent prompt${label}`)
      .refine((v) => v.includes("{name}"), "Include {name} so the caller hears who assisted them")
      .refine(only(["{name}", "{department}"]), allowedMsg(["{name}", "{department}"])), "sticky_offer"),
    redirecting: opt(z.string().trim().max(300, "Must be at most 300 characters")
      .refine(only(["{name}"]), "Only {name} can be used"), "redirecting"),
    hold: opt(z.string().trim().max(300, "Must be at most 300 characters")
      .refine((v) => !/[{}]/.test(v), "No {placeholders} here"), "hold"),
    voicemail: opt(trimmed(10, 500, `Voicemail message${label}`), "voicemail"),
  };
}
/** { greeting: s } -> { greeting_en: s } */
const suffixed = <T extends Record<string, z.ZodType>>(o: T) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [`${k}_en`, v])) as { [K in keyof T & string as `${K}_en`]: T[K] };

const officeHoursSchema = z.object({
  timezone: z.string().min(1).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown timezone"),
  days: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one working day"),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
}).refine((o) => o.start < o.end, { message: "Closing time must be after opening time", path: ["end"] });
/**
 * Hold queue + hold music (2026-11-27). A custom tone must be an https link to a WAV or MP3
 * (Exotel fetches it during the call; it recommends 8 kHz, 16-bit, mono WAV).
 */
export const holdQueueSchema = z.object({
  enabled: z.boolean(),
  max_wait_sec: z.number({ error: "Enter the number of seconds" }).int("Whole seconds only")
    .min(30, "At least 30 seconds").max(600, "At most 600 seconds (10 minutes)"),
  music: z.enum(["telecrm", "default", "ringtone", "custom"], { error: "Pick the hold music" }),
  music_url: z.string().trim().max(500, "Must be at most 500 characters").default(""),
}).superRefine((h, ctx) => {
  if (h.music !== "custom") return;
  if (!h.music_url) { ctx.addIssue({ code: "custom", path: ["music_url"], message: "Paste the link to your music file" }); return; }
  let u: URL;
  try { u = new URL(h.music_url); } catch { ctx.addIssue({ code: "custom", path: ["music_url"], message: "Enter a full link starting with https://" }); return; }
  if (u.protocol !== "https:") ctx.addIssue({ code: "custom", path: ["music_url"], message: "The link must start with https://" });
  else if (!/\.(wav|mp3)$/i.test(u.pathname)) ctx.addIssue({ code: "custom", path: ["music_url"], message: "The link must point to a .wav or .mp3 file" });
});

export const routingConfigSchema = z.object({
  sticky_days: z.number().int().min(1).max(30),
  max_reprompts: z.number().int().min(0).max(3),
  office_hours: officeHoursSchema,
  dept_miss_behavior: z.enum(["crm", "ring_department_group"]).default("crm"),
  missed_call_window_days: z.number().int().min(0, "0 means no limit").max(365, "At most 365 days").default(0),
  parallel_ring_max: z.number().int().min(1).max(10, "Exotel rings at most 10 numbers at once").default(1),
  hold_queue: holdQueueSchema.default(DEFAULT_ROUTING_CONFIG.hold_queue),
  prompts: z.object({
    ...promptRules("", {
      connecting: DEFAULT_CONNECTING_PROMPT, redirecting: DEFAULT_REDIRECTING_PROMPT, hold: DEFAULT_HOLD_PROMPT, known_caller: DEFAULT_KNOWN_CALLER_PROMPT, recording_notice: DEFAULT_RECORDING_NOTICE,
      sticky_offer: DEFAULT_STICKY_PROMPT, voicemail: DEFAULT_ROUTING_CONFIG.prompts.voicemail,
    }), // greeting, re-prompt and after-hours have no default: the database requires them
    ...suffixed(promptRules(" (English)", DEFAULT_ENGLISH_PROMPTS)),
    main_language: z.enum(["en", "hi"], { error: "Pick English or Hindi" }).default("en"),
    // spoken before the menu; key 0 switches to the other language. Empty = no choice offered.
    language_option: z.string().trim().max(200, "Must be at most 200 characters")
      .refine((v) => !/[{}]/.test(v), "No {placeholders} here")
      .default(DEFAULT_LANGUAGE_OPTION),
    // kept when Settings saves (written on the IVR Menu page, 2026-12-05)
    menu_intro: z.string().trim().max(500).optional(),
    menu_intro_en: z.string().trim().max(500).optional(),
  }).superRefine((p, ctx) => {
    if (p.language_option && !p.language_option.includes("0")) {
      ctx.addIssue({ code: "custom", path: ["language_option"], message: "Tell callers to press 0 (the language key)" });
    }
  }),
});

/** From/To filter on calls and reports (see lib/utils/date-range.ts for the rules). */
export const dateRangeSchema = z.object({
  from: z.iso.datetime({ offset: true, error: "Start date must be a valid date" }).optional(),
  to: z.iso.datetime({ offset: true, error: "End date must be a valid date" }).optional(),
}).superRefine((r, ctx) => {
  for (const i of isoRangeIssues(r.from, r.to)) ctx.addIssue({ code: "custom", path: [i.path], message: i.message });
});

/* ---------- telephony ---------- */
const at = z.iso.datetime({ offset: true }).optional();
export const outboundSchema = z.object({
  agent_id: uuid, to: phoneSchema, result: z.enum(["answered", "busy", "no_answer", "failed"]).optional(),
  at, idempotencyKey: z.string().min(8).max(100),
});
/** "Call now" on a reminder: the server picks the number; `result` only in simulation mode. */
export const reminderCallSchema = z.object({
  result: z.enum(["answered", "busy", "no_answer", "failed"]).optional(),
  idempotencyKey: z.string().min(8).max(100),
});
export const transferSchema = z.object({
  call_id: uuid, to_member_id: uuid, department_id: uuid.optional().nullable(),
  result: z.enum(["answered", "busy", "no_answer", "failed"]).optional(), at, idempotencyKey: z.string().min(8).max(100),
});
/** Transcribe one recording now (call page). `retry` re-tries a failed transcript. */
export const transcribeSchema = z.object({ recording_id: uuid, retry: z.boolean().optional() });
/** "Call back from colleague" transfer of a live call. `result` = simulated outcome, simulation only. */
/** Assign a call to a colleague with a note (2026-11-30). */
export const callAssignSchema = z.object({
  call_id: uuid, assigned_to: uuid,
  note: optionalText(1000),
});
export const callAssignUpdateSchema = z.object({ id: uuid, status: z.enum(["open", "done"]) });
/** The assigner saw these "completed" notices (2026-12-01). */
export const callAssignSeenSchema = z.object({ ids: z.array(uuid).min(1, "Nothing to mark").max(100, "At most 100 at a time") });

export const callbackTransferSchema = z.object({
  call_id: uuid, to_member_id: uuid, department_id: uuid.optional().nullable(),
  result: z.enum(["answered", "busy", "no_answer", "failed"]).optional(),
  idempotencyKey: z.string().min(8).max(100),
});
/** SKA OS accounts sign in with a username (3-20 chars: letters, numbers, . _) or their email. */
export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Enter your username or email").max(254)
    .refine((v) => (v.includes("@") ? z.email().safeParse(v).success : /^[A-Za-z0-9._]{3,20}$/.test(v)), "Enter a valid username or email"),
  password: z.string().min(1, "Enter your password").max(200),
});

/** /api/sticky (2026-12-02): exactly one of client, member, mine=1, all=1. */
export const stickyQuerySchema = z.object({
  client: z.uuid("Not a valid client id").optional(),
  member: z.uuid("Not a valid member id").optional(),
  mine: z.literal("1").optional(),
  all: z.literal("1").optional(),
}).refine((q) => [q.client, q.member, q.mine, q.all].filter(Boolean).length === 1, "Give exactly one of client, member, mine or all");

/** IVR Menu page (2026-12-05): the menu's start and its options, keys 1-9 each used once. */
export const ivrOptionSchema = z.object({
  digit: z.number().int().min(1, "Keys are 1 to 9").max(9, "Keys are 1 to 9"),
  action: z.enum(["crm", "missed_call", "department", "member", "voicemail"], { error: "Choose what the key does" }),
  department_id: uuid.nullable().default(null),
  member_id: uuid.nullable().default(null),
  label: trimmed(2, 60, "Spoken name").refine((v) => !/[{}]/.test(v), "No {placeholders} here"),
  label_hi: z.string().trim().max(60, "Must be at most 60 characters").refine((v) => !/[{}]/.test(v), "No {placeholders} here").nullable().default(null)
    .transform((v) => v || null),
}).superRefine((o, ctx) => {
  if (o.action === "department" && !o.department_id) ctx.addIssue({ code: "custom", path: ["department_id"], message: "Choose the department" });
  if (o.action === "member" && !o.member_id) ctx.addIssue({ code: "custom", path: ["member_id"], message: "Choose the person" });
});
export const ivrMenuSchema = z.object({
  intro_en: trimmed(10, 400, "English start of the menu"),
  intro_hi: trimmed(10, 400, "Hindi start of the menu"),
  options: z.array(ivrOptionSchema).min(1, "Add at least one option").max(9, "At most 9 options (keys 1 to 9)"),
}).superRefine((m, ctx) => {
  const seen = new Set<number>();
  m.options.forEach((o, i) => {
    if (seen.has(o.digit)) ctx.addIssue({ code: "custom", path: ["options", i, "digit"], message: `Key ${o.digit} is used twice` });
    seen.add(o.digit);
  });
});
/** A new department (2026-12-05): it has no menu key until the IVR menu points to it. */
export const departmentCreateSchema = z.object({ name: trimmed(2, 60, "Department name"), description: optionalText(300) });
