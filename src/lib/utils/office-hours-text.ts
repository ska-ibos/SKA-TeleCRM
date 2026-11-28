import type { CallLanguage, OfficeHours } from "../constants";

/**
 * Office hours as spoken words, so caller messages follow Settings -> Office hours
 * (2026-11-27). Messages use {days}, {opens} and {closes}; they are filled in every time the
 * message is spoken, so changing the hours changes what callers hear.
 *
 *   English: "Monday to Saturday", "10 AM", "6:30 PM"
 *   Hindi (Roman script, as the other prompts): "Somvaar se Shanivaar", "subah 10 baje", "shaam 6 baj kar 30 minute"
 */
export const OFFICE_HOURS_PLACEHOLDERS = ["{days}", "{opens}", "{closes}"] as const;

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const HI_DAYS = ["Ravivaar", "Somvaar", "Mangalvaar", "Budhvaar", "Guruvaar", "Shukravaar", "Shanivaar"];
/** Week order for speaking: Monday first, Sunday last. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** Consecutive runs of working days in week order, e.g. [1..6] -> [[1..6]], [1,3,4] -> [[1],[3,4]]. */
function runs(days: number[]): number[][] {
  const set = new Set(days);
  const out: number[][] = [];
  for (const d of WEEK) {
    if (!set.has(d)) continue;
    const last = out.at(-1);
    if (last && WEEK.indexOf(last.at(-1)!) === WEEK.indexOf(d) - 1) last.push(d); else out.push([d]);
  }
  return out;
}

export function spokenDays(days: number[], lang: CallLanguage): string {
  const names = lang === "en" ? EN_DAYS : HI_DAYS;
  const uniq = [...new Set(days.filter((d) => d >= 0 && d <= 6))];
  if (uniq.length === 7) return lang === "en" ? "every day" : "har din";
  const parts = runs(uniq).map((r) => r.length >= 3
    ? `${names[r[0]]} ${lang === "en" ? "to" : "se"} ${names[r.at(-1)!]}`
    : r.map((d) => names[d]).join(lang === "en" ? " and " : " aur "));
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} ${lang === "en" ? "and" : "aur"} ${parts.at(-1)}`;
}

/** "18:00" -> "6 PM" / "shaam 6 baje"; "09:30" -> "9:30 AM" / "subah 9 baj kar 30 minute". */
export function spokenTime(hhmm: string, lang: CallLanguage): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const h = Number(m[1]) % 24, min = Number(m[2]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (lang === "en") {
    if (h === 12 && min === 0) return "12 noon";
    if (h === 0 && min === 0) return "midnight";
    return `${h12}${min ? `:${m[2]}` : ""} ${h < 12 ? "AM" : "PM"}`;
  }
  const period = h >= 5 && h < 12 ? "subah" : h >= 12 && h < 16 ? "dopahar" : h >= 16 && h < 20 ? "shaam" : "raat";
  return `${period} ${h12} ${min ? `baj kar ${min} minute` : "baje"}`;
}

/** Fill {days}, {opens}, {closes} in a caller message. Other text is left as it is. */
export function fillOfficeHours(text: string, oh: Pick<OfficeHours, "days" | "start" | "end">, lang: CallLanguage): string {
  return text
    .replaceAll("{days}", spokenDays(oh.days, lang))
    .replaceAll("{opens}", spokenTime(oh.start, lang))
    .replaceAll("{closes}", spokenTime(oh.end, lang));
}
