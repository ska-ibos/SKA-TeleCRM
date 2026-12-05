/**
 * The spoken IVR menu from its options (2026-12-05), shared by the server (saving) and the
 * IVR Menu page (live preview).
 */
export type IvrActionKind = "crm" | "missed_call" | "department" | "member" | "voicemail";
export interface MenuOption { digit: number; action: IvrActionKind; department_id: string | null; member_id: string | null; label: string; label_hi: string | null }

/** Hindi names of the usual options, used when a Hindi name is not given. */
export const HI_NAMES: Record<string, string> = {
  "crm desk": "हमारी सी आर एम टीम", "our crm team": "हमारी सी आर एम टीम", "crm team": "हमारी सी आर एम टीम",
  "missed-call callback": "मिस्ड कॉल", "missed call": "मिस्ड कॉल", "a missed call": "मिस्ड कॉल",
};

/** "For GST, press 6." / "जी एस टी के लिए 6 दबाइए।" — the menu, from the start and the options, in key order. */
export function menuText(intro: string, options: MenuOption[], lang: "en" | "hi"): string {
  const sorted = [...options].sort((a, b) => a.digit - b.digit);
  const lines = sorted.map((o) => lang === "hi"
    ? `${o.label_hi?.trim() || HI_NAMES[o.label.trim().toLowerCase()] || o.label.trim()} के लिए ${o.digit} दबाइए।`
    : `For ${o.label.trim()}, press ${o.digit}.`);
  return [intro.trim(), ...lines].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}
