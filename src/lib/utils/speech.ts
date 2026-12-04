/**
 * Text that Exotel's text-to-speech reads aloud (2026-12-01).
 * Short forms that the voice would read as a word ("MIS" as "miss", "ROC" as "rock") are
 * spelled out letter by letter. Applied to every text TeleCRM sends to Exotel, so greetings
 * typed in Settings and department names are covered too.
 */
const SPELL_OUT = ["MIS", "ROC", "FA", "CRM", "GST", "KYC"]; // FA, CRM, GST, KYC added 2026-12-04
const PATTERN = new RegExp(`\\b(${SPELL_OUT.join("|")})\\b`, "g");

export function speakable(text: string): string;
export function speakable(text: string | undefined): string | undefined;
export function speakable(text: string | undefined): string | undefined {
  return text?.replace(PATTERN, (w) => w.split("").join(" "));
}
