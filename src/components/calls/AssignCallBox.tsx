"use client";
import Link from "next/link";
import { useState } from "react";
import { Check, RotateCcw, UserRoundPlus } from "lucide-react";
import { Avatar, Badge, Button, Card, Field, useToast } from "../common/ui";
import { CharCount, Select, type Option } from "../common/form";
import { apiFetch, useApi } from "@/hooks/useApi";
import { useUser } from "../layout/UserContext";
import { fmtDateTime } from "@/lib/utils/date";
import type { getCallDetail } from "@/lib/services/call.service";
import type { TeamMember } from "@/types";

type Detail = Awaited<ReturnType<typeof getCallDetail>>;

/**
 * Assign this call to a colleague with a note (2026-11-30). They get it under Assigned calls,
 * with the call's details, recording and transcript, until they mark it done.
 */
export function AssignCallBox({ d, reload }: { d: Detail; reload: () => void }) {
  const toast = useToast();
  const { user } = useUser();
  const team = useApi<TeamMember[]>("/api/team");
  const [to, setTo] = useState(""), [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const open = d.assignments.filter((a) => a.status === "open").map((a) => a.assigned_to);
  const options: Option[] = [{ value: "", label: "— choose —" }, ...(team.data ?? [])
    .filter((m) => m.is_active && m.id !== user.memberId)
    .map((m) => ({ value: m.id, label: m.full_name, hint: open.includes(m.id) ? "already assigned" : m.status }))];
  const toName = (team.data ?? []).find((m) => m.id === to)?.full_name;

  async function assign() {
    if (!to) return setErr("Choose who to assign it to");
    if (open.includes(to)) return setErr(`Already assigned to ${toName}`);
    setBusy(true);
    try {
      await apiFetch("/api/calls/assign", { body: { call_id: d.call.id, assigned_to: to, note: note.trim() || null } });
      toast.success(`Assigned to ${toName}. They can see the call, its recording and transcript under Assigned calls.`);
      setTo(""); setNote(""); setErr("");
      reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  async function setStatus(id: string, status: "open" | "done") {
    try { await apiFetch("/api/calls/assigned", { method: "PATCH", body: { id, status } }); reload(); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Card title={<span className="flex items-center gap-2"><UserRoundPlus className="h-4 w-4" />Assign this call</span>}
      actions={<Link className="link text-xs" href="/assigned">Assigned calls</Link>}>
      {d.assignments.length > 0 && (
        <ul className="mb-4 space-y-2">
          {d.assignments.map((a) => (
            <li key={a.id} className="flex gap-3 rounded-xl border border-slate-100 p-3 text-sm">
              <Avatar name={a.assigned_to_name ?? "?"} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5">
                  <b className="font-semibold">{a.assigned_to_name ?? "Former member"}</b>
                  <Badge tone={a.status === "open" ? "amber" : "green"}>{a.status === "open" ? "open" : "done"}</Badge>
                  <span className="text-xs text-slate-500">by {a.assigned_by_name ?? "admin"} · {fmtDateTime(a.created_at)}</span>
                </p>
                {a.note && <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-slate-50 px-2.5 py-1.5 text-slate-700">{a.note}</p>}
              </div>
              {(a.assigned_to === user.memberId || a.assigned_by === user.memberId) && (
                a.status === "open"
                  ? <Button size="sm" variant="ghost" onClick={() => setStatus(a.id, "done")} title="Mark done"><Check className="h-3.5 w-3.5" /></Button>
                  : <Button size="sm" variant="ghost" onClick={() => setStatus(a.id, "open")} title="Open again"><RotateCcw className="h-3.5 w-3.5" /></Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3">
        <Field label="Assign to" error={err} required hint="They see the call's details, recording and transcript">
          <Select value={to} onChange={(v) => { setTo(v); setErr(""); }} options={options} placeholder="— choose —" invalid={!!err} aria-label="Assign to" searchPlaceholder="Search team…" />
        </Field>
        <Field label="Note for them">
          <textarea className="input min-h-20" maxLength={1000} placeholder="e.g. Please call them back about the GST notice and send the challan copy" value={note} onChange={(e) => setNote(e.target.value)} />
          <span className="mt-1 flex justify-end"><CharCount value={note} max={1000} /></span>
        </Field>
      </div>
      <Button className="mt-3" loading={busy} onClick={assign}><UserRoundPlus className="h-4 w-4" />{toName ? `Assign to ${toName}` : "Assign"}</Button>
    </Card>
  );
}
