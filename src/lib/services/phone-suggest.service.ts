import type { Store } from "../data/types";
import type { Call, Client } from "@/types";
import { listClients } from "./client.service";
import { formatPhone } from "../utils/phone";

/**
 * Numbers to pick from when making a reminder (2026-11-30): the chosen client's numbers, clients
 * matching the search (name, company, or 3+ digits), and recent callers. The person may still
 * type any number; the reminder schema checks it.
 */
export interface PhoneSuggestion { phone: string; label: string }

const real = (n: string | null | undefined) => !!n && /^\+\d{8,15}$/.test(n);

export async function suggestPhones(store: Store, f: { q?: string; clientId?: string | null } = {}): Promise<PhoneSuggestion[]> {
  const out = new Map<string, string>();
  const add = (phone: string, label: string) => { if (real(phone) && !out.has(phone) && out.size < 20) out.set(phone, label); };
  const q = (f.q ?? "").trim().slice(0, 50);

  if (f.clientId) {
    const [c] = await listClients(store, {}).then((all) => all.filter((x) => x.id === f.clientId));
    for (const p of c?.phones ?? []) add(p.phone, `${c!.name}${p.label ? ` · ${p.label}` : ""}${p.is_primary ? " (primary)" : ""}`);
  }
  if (q.length >= 2) {
    for (const c of (await listClients(store, { q })).slice(0, 10)) {
      for (const p of c.phones) add(p.phone, `${c.name}${p.label ? ` · ${p.label}` : ""}`);
    }
  }
  // recent callers (and people called), newest first
  const digits = q.replace(/\D/g, "");
  const [calls, clients] = await Promise.all([
    store.list<Call>("calls", { order: { column: "started_at", ascending: false }, limit: 200 }),
    store.list<Client>("clients"),
  ]);
  for (const c of calls) {
    const n = c.direction === "inbound" ? c.from_number : c.to_number;
    if ((digits.length >= 3 && !n.includes(digits)) || (q && digits.length < 3 && q.length >= 2)) continue;
    const who = clients.find((x) => x.id === c.client_id)?.name ?? "Unknown caller";
    add(n, `${who} · last call ${new Date(c.started_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`);
  }
  return [...out].map(([phone, label]) => ({ phone, label: `${label} · ${formatPhone(phone)}` }));
}
