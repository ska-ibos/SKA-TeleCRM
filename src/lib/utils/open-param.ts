/**
 * The item shown in a list page's side preview lives in the URL as `?open=<id>`, so it survives
 * a reload and can be shared. Ids are UUIDs everywhere in TeleCRM; anything else is ignored.
 */
export const OPEN_PARAM = "open";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseOpenId(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length !== 36) return null;
  return UUID_RE.test(value) ? value.toLowerCase() : null;
}

/** Query string with `open` set (or removed when `id` is null), keeping every other param (e.g. `tab`). */
export function withOpenId(search: string, id: string | null): string {
  const p = new URLSearchParams(search);
  const clean = parseOpenId(id);
  if (clean) p.set(OPEN_PARAM, clean);
  else p.delete(OPEN_PARAM);
  const s = p.toString();
  return s ? `?${s}` : "";
}
