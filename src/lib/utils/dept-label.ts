/** "6 · GST", or just "GST" for a department that no menu key reaches (2026-12-05). */
export const deptLabel = (d: { ivr_key?: number | null; name: string }) => (d.ivr_key ? `${d.ivr_key} · ${d.name}` : d.name);
