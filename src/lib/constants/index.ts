export const APP_NAME = "SKA TeleCRM";
export const COMPANY = "Single Key Advisory Pvt. Ltd.";
export const CRM_DESK_NAME = "Jinofer";
export const OPERATIONS_LINE = "OPERATIONS";

export const DEPARTMENT_SEED: { key: number; name: string; kind: "crm" | "missed_call" | "department"; members: string[] }[] = [
  { key: 1, name: "CRM Desk", kind: "crm", members: ["Jinofer"] },
  { key: 2, name: "Missed-call callback", kind: "missed_call", members: [] },
  { key: 3, name: "FA 360", kind: "department", members: ["Urja", "Jenish", "Prassana"] },
  { key: 4, name: "Internal Audit", kind: "department", members: ["Hiren", "Shruti", "Rajat", "Prassana"] },
  { key: 5, name: "MIS", kind: "department", members: ["Urja", "Prachi", "Vilas"] },
  { key: 6, name: "GST", kind: "department", members: ["Sneha", "Hiren", "Shruti", "Komal", "Rajat"] },
  { key: 7, name: "Income Tax", kind: "department", members: ["Hiren", "Shruti", "Komal", "Rajat"] },
  { key: 8, name: "Accounting", kind: "department", members: ["Hiren", "Shruti", "Komal"] },
  { key: 9, name: "ROC", kind: "department", members: ["Shruti", "Rahul"] },
];

export interface OfficeHours { timezone: string; days: number[]; start: string; end: string }
/** Every caller message exists in English (`<key>_en`) and Hindi (`<key>`). */
export const PROMPT_KEYS = ["known_caller", "recording_notice", "last_contact", "greeting", "reprompt", "sticky_offer", "connecting", "redirecting", "hold", "voicemail", "after_hours"] as const;
export type PromptKey = (typeof PROMPT_KEYS)[number];
/** While the menu plays, this key switches the call to the other language. */
export const LANGUAGE_KEY = "0";
export type CallLanguage = "hi" | "en";

export interface Prompts extends Record<PromptKey, string>, Record<`${PromptKey}_en`, string> {
  /** Language every call starts in (2026-11-26: English). */
  main_language: CallLanguage;
  /** Spoken just before the menu, e.g. "Hindi mein baat karne ke liye 0 dabaiye." Empty = no language choice. */
  language_option: string;
  /** The start of the menu before the options, written on the IVR Menu page (2026-12-05). */
  menu_intro?: string;
  menu_intro_en?: string;
}
/** The messages of one language. */
export type PromptSet = Record<PromptKey, string>;

/*
 * Default IVR wording - Hinglish, as specified (SKA TeleCRM spec v1.1 §5). Every prompt is
 * editable in Settings; values saved there win over these defaults.
 */
/** Played while an agent who has an extension is rung. {name} and {extension} are filled in. */
export const DEFAULT_CONNECTING_PROMPT = "Aapko {name} se connect kiya ja raha hai. Agli baar seedha {name} se baat karne ke liye extension {extension} ke baad hash dabaiye.";
/**
 * Spoken when the person the caller asked for (extension, sticky agent, key 2) is busy, offline
 * or unreachable, before the call goes to someone else. {name} = that person. Empty = not spoken.
 */
export const DEFAULT_REDIRECTING_PROMPT = "{name} abhi uplabdh nahi hain, isliye aapki call hamari team ko transfer ki ja rahi hai. Kripya line par bane rahiye.";
/**
 * Spoken before the caller is put on hold because nobody on the CRM desk is free (hold queue,
 * 2026-11-27). Empty = not spoken; the caller only hears the hold music.
 */
export const DEFAULT_HOLD_PROMPT = "Hamari team ke sabhi sadasya abhi doosri call par hain. Kripya line par bane rahiye, agle uplabdh sadasya se aapko joda jayega.";
/**
 * After hours. {days}, {opens} and {closes} are filled in from Settings -> Office hours each time
 * it is spoken (2026-11-27), so changing the hours changes the message.
 */
export const DEFAULT_AFTER_HOURS_PROMPT = "Single Key Advisory ko call karne ke liye dhanyavaad. Hamara office {days}, {opens} se {closes} tak khula rehta hai. Hum agle working din aapko call karenge.";
/**
 * After-hours messages saved before 2026-11-27 with the hours typed in. A saved message that is
 * exactly one of these is read as today's default, so it follows the office hours from now on.
 * A message an admin wrote differently is never changed.
 */
export const OLD_AFTER_HOURS_PROMPTS: Record<"hi" | "en", string[]> = {
  hi: ["Single Key Advisory ko call karne ke liye dhanyavaad. Hamara office Somvaar se Shanivaar, subah 10 se shaam 7 baje tak khula rehta hai. Beep ke baad apna sandesh chhodiye, hum aapko call karenge."],
  en: ["Thank you for calling Single Key Advisory. Our office is open Monday to Saturday, 10 AM to 7 PM. We will call you back on the next working day."],
};
/** Swap a saved fixed-hours default for the placeholder version (see OLD_AFTER_HOURS_PROMPTS). */
export function upgradePrompts<P extends Partial<Prompts>>(p: P): P {
  const out = { ...p };
  if (out.after_hours && OLD_AFTER_HOURS_PROMPTS.hi.includes(out.after_hours.trim())) out.after_hours = DEFAULT_AFTER_HOURS_PROMPT;
  if (out.after_hours_en && OLD_AFTER_HOURS_PROMPTS.en.includes(out.after_hours_en.trim())) out.after_hours_en = DEFAULT_ENGLISH_PROMPTS.after_hours;
  return out;
}
/** Spoken first when the caller is a recognised client. {name} = client name. Empty = skipped. */
export const DEFAULT_KNOWN_CALLER_PROMPT = "Namaste {name} ji!";
/** Legal notice that the call is recorded (Exotel records live calls). Empty = not spoken. */
export const DEFAULT_RECORDING_NOTICE = "Yeh call record ki ja rahi hai.";
/**
 * Offered before the menu when the caller recently spoke with someone (2026-12-02).
 * {name} = that person. 1 = ring them, 2 = the menu. Empty = not offered.
 */
export const DEFAULT_LAST_CONTACT_PROMPT = "Pichhli baar aapki baat {name} se hui thi. {name} se baat karne ke liye 1 dabaiye. Baaki options ke liye 2 dabaiye.";
/** Sticky sub-menu. {department} and {name} are filled in. */
export const DEFAULT_STICKY_PROMPT = "{department} ke liye aapki pichhli baat {name} se hui thi. {name} se baat karne ke liye 1 dabaiye, nahi toh 2 dabaiye.";
/** Spoken before the English menu. Pressing 0 switches the call to Hindi. */
export const DEFAULT_LANGUAGE_OPTION = "Hindi mein baat karne ke liye 0 dabaiye.";
export const DEFAULT_ENGLISH_PROMPTS: PromptSet = {
  known_caller: "Hello {name}!",
  recording_notice: "This call is being recorded.",
  last_contact: "You last spoke with {name}. To talk to {name} again, press 1. For all other options, press 2.",
  greeting:
    "Welcome to Single Key Advisory. If you know the extension of the team member you want, dial the extension followed by hash. For our CRM team, press 1. For a missed call, press 2. For FA 360, press 3. For Internal Audit, press 4. For MIS, press 5. For GST, press 6. For Income Tax, press 7. For Accounting, press 8. For ROC, press 9.",
  reprompt: "Sorry, we did not get a valid input. Please try again.",
  sticky_offer: "For {department}, you last spoke with {name}. Press 1 to talk to {name}, or press 2 for our CRM team.",
  connecting: "Connecting you to {name}. Next time, dial extension {extension} followed by hash to reach {name} directly.",
  redirecting: "{name} is not available right now, so your call is being redirected to our team. Please stay on the line.",
  hold: "All our team members are on other calls right now. Please stay on the line, and we will connect you to the next available person.",
  voicemail: "Our team is busy right now. We will call you back shortly.",
  after_hours: "Thank you for calling Single Key Advisory. Our office is open {days}, {opens} to {closes}. We will call you back on the next working day.",
};

export type DeptMissBehavior = "crm" | "ring_department_group";

/**
 * What the caller hears while a phone rings (Exotel Connect `music_on_hold`):
 * "telecrm" = TeleCRM's own soft chime tone (default, 2026-11-27), "default" = Exotel's hold
 * music, "ringtone" = the normal ringing tone, "custom" = music_url.
 */
export type HoldMusic = "telecrm" | "default" | "ringtone" | "custom";
export interface HoldQueue {
  /** Nobody on the CRM desk is free: keep the caller on hold and ring the desk again, instead of voicemail. */
  enabled: boolean;
  /** Longest hold before voicemail, in seconds (30-600). */
  max_wait_sec: number;
  music: HoldMusic;
  /** https link to an 8 kHz mono WAV or an MP3, for music = "custom". */
  music_url: string;
}

export const DEFAULT_ROUTING_CONFIG = {
  sticky_days: 3,
  max_reprompts: 1,
  office_hours: { timezone: "Asia/Kolkata", days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "19:00" } as OfficeHours,
  /** No valid sticky for a department: "crm" (CRM desk routes and seeds the sticky) or ring the department's members. */
  dept_miss_behavior: "crm" as DeptMissBehavior,
  /** Key 2 only follows outbound calls this recent. 0 = no limit. */
  missed_call_window_days: 0,
  /** How many people ring at once for the CRM desk / a department group. 1 = one after another (Exotel parallel ringing is a paid add-on). */
  parallel_ring_max: 1,
  /** Hold queue + hold music (2026-11-27). */
  hold_queue: { enabled: true, max_wait_sec: 120, music: "telecrm", music_url: "" } as HoldQueue,
  prompts: {
    greeting:
      "Single Key Advisory mein aapka swagat hai. Jis team member se baat karni ho, unka extension pata ho toh extension ke baad hash dabaiye. Hamari CRM team ke liye 1 dabaiye. Missed call ke liye 2. FA 360 ke liye 3. Internal Audit ke liye 4. MIS ke liye 5. GST ke liye 6. Income Tax ke liye 7. Accounting ke liye 8. ROC ke liye 9.",
    reprompt: "Maaf kijiye, humein sahi input nahi mila. Kripya dobara koshish karein.",
    after_hours:
      DEFAULT_AFTER_HOURS_PROMPT,
    voicemail: "Abhi hamari team vyast hai. Beep ke baad apna sandesh chhodiye, hum aapko jald hi call karenge.",
    connecting: DEFAULT_CONNECTING_PROMPT,
    redirecting: DEFAULT_REDIRECTING_PROMPT,
    hold: DEFAULT_HOLD_PROMPT,
    sticky_offer: DEFAULT_STICKY_PROMPT,
    known_caller: DEFAULT_KNOWN_CALLER_PROMPT,
    recording_notice: DEFAULT_RECORDING_NOTICE,
    last_contact: DEFAULT_LAST_CONTACT_PROMPT,
    main_language: "en",
    language_option: DEFAULT_LANGUAGE_OPTION,
    ...(Object.fromEntries(PROMPT_KEYS.map((k) => [`${k}_en`, DEFAULT_ENGLISH_PROMPTS[k]])) as Record<`${PromptKey}_en`, string>),
  } as Prompts,
};

export const mainLanguage = (p: Pick<Prompts, "main_language">): CallLanguage => (p.main_language === "hi" ? "hi" : "en");
export const otherLanguage = (l: CallLanguage): CallLanguage => (l === "en" ? "hi" : "en");
/** The call's language: what the caller switched to with key 0, else the main language. */
export const callLanguage = (p: Pick<Prompts, "main_language">, chosen: CallLanguage | undefined): CallLanguage => chosen ?? mainLanguage(p);

/** The messages a caller hears in a language. An English message that was never saved falls back to Hindi. */
export function promptsFor(p: Prompts, lang: CallLanguage): PromptSet {
  const out = {} as PromptSet;
  for (const k of PROMPT_KEYS) out[k] = lang === "en" ? (p[`${k}_en`] ?? p[k]) : p[k];
  return out;
}
export type RoutingConfig = typeof DEFAULT_ROUTING_CONFIG;

export const ROLE_LABELS = { admin: "Admin", crm_desk: "CRM Desk", manager: "Manager", agent: "Agent" } as const;

/** Who may do what - enforced in API routes (backend) and mirrored by RLS. */
export const PERMISSIONS = {
  "clients:write": ["admin", "crm_desk", "manager"],
  "clients:delete": ["admin", "manager"],
  "team:write": ["admin"],
  "departments:write": ["admin"],
  "extensions:write": ["admin"],
  "settings:write": ["admin"],
  "audit:read": ["admin"],
  "reports:read": ["admin", "manager", "crm_desk"],
  "calls:transfer": ["admin", "crm_desk", "manager", "agent"],
  "calls:outbound": ["admin", "crm_desk", "manager", "agent"],
  "tags:write": ["admin", "crm_desk", "manager"],
} as const;
export type Permission = keyof typeof PERMISSIONS;
