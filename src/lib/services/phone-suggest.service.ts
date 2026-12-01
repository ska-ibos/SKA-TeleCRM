import type { Store } from "../data/types";
import type { Call, Client } from "@/types";
import { listClients } from "./client.service";
import { formatPhone } from "../utils/phone";
import { canSeeCall, type Scope } from "./access.service";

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

/* ---------------- the reminder form's "Choose" picker (2026-12-01) ---------------- */

export interface PhonePick {
  phone: string; name: string; detail: string;
  /** set for a missed call: the reminder is linked to that call and its client */
  call_id: string | null; client_id: string | null;
}
const MISSED: readonly Call["status"][] = ["missed", "voicemail", "no_answer", "busy"];
const matches = (q: string, name: string | null | undefined, phone: string) => {
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return (!!name && name.toLowerCase().includes(q.toLowerCase())) || (digits.length >= 3 && phone.includes(digits));
};

/**
 * Two lists for the picker: `missed` = recent missed incoming calls (last 30 days, one row per
 * number, newest first, only calls the user may see), `clients` = clients with their numbers.
 * `q` searches names and 3+ digits. At most 50 rows.
 */
export async function pickPhones(store: Store, scope: Scope, f: { source: "missed" | "clients"; q?: string }): Promise<PhonePick[]> {
  const q = (f.q ?? "").trim().slice(0, 50);
  if (f.source === "clients") {
    const out: PhonePick[] = [];
    const list = (await listClients(store, q ? { q } : {})).sort((a, b) => a.name.localeCompare(b.name));
    for (const c of list) {
      for (const p of c.phones) {
        if (!real(p.phone) || out.length >= 50) continue;
        out.push({ phone: p.phone, name: c.name, detail: [c.company, p.label, p.is_primary ? "primary" : null].filter(Boolean).join(" · ") || "Client", call_id: null, client_id: c.id });
      }
      if (out.length >= 50) break;
    }
    return out;
  }
  const since = Date.now() - 30 * 86400_000;
  const [calls, clients] = await Promise.all([
    store.list<Call>("calls", { in: { status: [...MISSED] }, eq: { direction: "inbound" }, order: { column: "started_at", ascending: false }, limit: 500 }),
    store.list<Client>("clients"),
  ]);
  const byNumber = new Map<string, { call: Call; count: number }>();
  for (const c of calls) {
    if (c.is_simulated || Date.parse(c.started_at) < since || !real(c.from_number) || !canSeeCall(scope, c)) continue;
    const hit = byNumber.get(c.from_number);
    if (hit) hit.count++; else byNumber.set(c.from_number, { call: c, count: 1 });
  }
  const out: PhonePick[] = [];
  for (const { call, count } of byNumber.values()) {
    const name = clients.find((x) => x.id === call.client_id)?.name ?? null;
    if (!matches(q, name, call.from_number)) continue;
    const when = new Date(call.started_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    out.push({
      phone: call.from_number, name: name ?? "Unknown caller",
      detail: `${call.status.replace("_", " ")} · ${when}${count > 1 ? ` · ${count} missed calls` : ""}`,
      call_id: call.id, client_id: call.client_id ?? null,
    });
    if (out.length >= 50) break;
  }
  return out;
}
