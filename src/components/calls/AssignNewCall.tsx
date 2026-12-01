"use client";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, History, PhoneMissed, Search, UserRoundPlus } from "lucide-react";
import { Badge, Button, Field, Loading, Modal, cx, statusTone, useToast } from "../common/ui";
import { CharCount, Select, type Option } from "../common/form";
import { apiFetch, useApi } from "@/hooks/useApi";
import { useUser } from "../layout/UserContext";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime, fmtDuration } from "@/lib/utils/date";
import { callAssignSchema } from "@/lib/validations";
import type { EnrichedCall } from "@/lib/services/call.service";
import type { TeamMember } from "@/types";

type Tab = "missed" | "recent";
/** Assigned Calls lists refresh at once when a call is assigned from here. */
export const ASSIGNED_CHANGED = "tc:assigned-changed";

/**
 * "Assign a call" on the Assigned Calls page (2026-12-01): pick a call from two tabs, Missed calls
 * and Recent calls, each searchable by caller name, number or agent; then the colleague and a
 * note. Same rules as assigning from a call's page (POST /api/calls/assign).
 */
export function AssignNewCall() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}><UserRoundPlus className="h-4 w-4" />Assign a call</Button>
      {open && <AssignDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function AssignDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { user } = useUser();
  const [tab, setTab] = useState<Tab>("missed");
  const [q, setQ] = useState(""), [sq, setSq] = useState("");
  useEffect(() => { const t = setTimeout(() => setSq(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const calls = useApi<EnrichedCall[]>(`/api/calls?limit=50${tab === "missed" ? "&status=missed" : ""}${sq ? `&q=${encodeURIComponent(sq)}` : ""}`);
  const team = useApi<TeamMember[]>("/api/team");
  const [callId, setCallId] = useState(""), [to, setTo] = useState(""), [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const rows = (calls.data ?? []).filter((c) => !c.is_simulated);
  const picked = rows.find((c) => c.id === callId) ?? null;
  const people: Option[] = [{ value: "", label: "— choose —" }, ...(team.data ?? [])
    .filter((m) => m.is_active && m.id !== user.memberId).map((m) => ({ value: m.id, label: m.full_name, hint: m.status }))];
  const toName = (team.data ?? []).find((m) => m.id === to)?.full_name;

  async function assign() {
    const r = callAssignSchema.safeParse({ call_id: callId, assigned_to: to, note });
    const errs: Record<string, string> = {};
    if (!callId) errs.call_id = "Pick a call from the list";
    if (!to) errs.assigned_to = "Choose who to assign it to";
    if (!r.success && !Object.keys(errs).length) errs.note = r.error.issues[0]?.message ?? "Check the note";
    if (Object.keys(errs).length) return setErrors(errs);
    setBusy(true);
    try {
      await apiFetch("/api/calls/assign", { body: r.data });
      toast.success(`Assigned to ${toName}. They see the caller's calls, recordings and transcripts under Assigned calls.`);
      window.dispatchEvent(new Event(ASSIGNED_CHANGED));
      onClose();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title="Assign a call"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={assign}><UserRoundPlus className="h-4 w-4" />{toName ? `Assign to ${toName}` : "Assign"}</Button></>}>
      <div className="space-y-4">
        <Field label="Call" error={errors.call_id} required>
          <div className={cx("overflow-hidden rounded-2xl border", errors.call_id ? "border-rose-300" : "border-slate-200")}>
            <div className="flex border-b border-slate-100 p-1.5" role="tablist" aria-label="Calls">
              {([["missed", "Missed calls", PhoneMissed], ["recent", "Recent calls", History]] as const).map(([t, label, Icon]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                  className={cx("flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition",
                    tab === t ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100")}>
                  <Icon className="h-4 w-4" />{label}
                </button>
              ))}
            </div>
            <div className="relative border-b border-slate-100 p-2">
              <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" placeholder="Search caller name, number or agent…" value={q} maxLength={50} aria-label="Search calls"
                onChange={(e) => setQ(e.target.value)} />
            </div>
            <ul className="max-h-64 overflow-y-auto overscroll-contain p-1.5" role="listbox" aria-label="Pick a call">
              {calls.loading && !calls.data ? <li className="p-2"><Loading rows={3} /></li>
                : calls.error ? <li className="px-3 py-6 text-center text-sm text-rose-600">{calls.error}</li>
                : !rows.length ? <li className="px-3 py-6 text-center text-sm text-slate-500">{sq ? "No call matches your search." : tab === "missed" ? "No missed calls." : "No calls yet."}</li>
                : rows.map((c) => {
                  const number = c.direction === "inbound" ? c.from_number : c.to_number;
                  const on = c.id === callId;
                  return (
                    <li key={c.id} role="option" aria-selected={on}>
                      <button type="button" onClick={() => { setCallId(c.id); setErrors((x) => ({ ...x, call_id: "" })); }}
                        className={cx("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition", on ? "bg-brand-50 ring-1 ring-brand-300" : "hover:bg-slate-50")}>
                        <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-full", c.direction === "outbound" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700")}>
                          {c.direction === "outbound" ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold">{c.client_name ?? "Unknown caller"}</span><Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge></span>
                          <span className="block truncate text-xs text-slate-500">{fmtDateTime(c.started_at)} · {fmtDuration(c.duration_sec)} · {c.agent_name ?? "no agent"}</span>
                        </span>
                        <span className="shrink-0 font-mono text-xs text-slate-600">{formatPhone(number)}</span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </div>
          {picked && <p className="mt-1.5 text-xs text-brand-800">Picked: <b>{picked.client_name ?? formatPhone(picked.direction === "inbound" ? picked.from_number : picked.to_number)}</b> · {fmtDateTime(picked.started_at)}</p>}
        </Field>
        <Field label="Assign to" error={errors.assigned_to} required hint="They see the caller's calls, recordings, transcripts and notes">
          <Select value={to} onChange={(v) => { setTo(v); setErrors((x) => ({ ...x, assigned_to: "" })); }} options={people} placeholder="— choose —" invalid={!!errors.assigned_to} aria-label="Assign to" searchPlaceholder="Search team…" />
        </Field>
        <Field label="Note for them" error={errors.note}>
          <textarea className="input min-h-20" maxLength={1000} placeholder="e.g. Please call them back about the GST notice" value={note} onChange={(e) => { setNote(e.target.value); setErrors((x) => ({ ...x, note: "" })); }} />
          <span className="mt-1 flex justify-end"><CharCount value={note} max={1000} /></span>
        </Field>
      </div>
    </Modal>
  );
}
