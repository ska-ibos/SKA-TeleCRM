"use client";
import { useEffect, useId, useState } from "react";
import { Phone } from "lucide-react";
import { Button, Field, Modal, useToast } from "../common/ui";
import { apiFetch, ApiError, useApi } from "@/hooks/useApi";
import { reminderSchema } from "@/lib/validations";
import { CharCount, Select, zodErrors, type Option } from "../common/form";
import { useUser } from "../layout/UserContext";
import type { TeamMember } from "@/types";

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function ReminderForm({ open, onClose, clientId, callId, onSaved }: { open: boolean; onClose: () => void; clientId?: string; callId?: string; onSaved: () => void }) {
  const { user } = useUser();
  const toast = useToast();
  const team = useApi<TeamMember[]>(open ? "/api/team" : null);
  const [title, setTitle] = useState(""), [due, setDue] = useState(localInput(new Date(Date.now() + 3600_000)));
  const [assignee, setAssignee] = useState(user.memberId ?? "");
  const [notify, setNotify] = useState<"both" | "in_app" | "whatsapp">("both");
  // phone to call back (2026-11-30): type any number, or pick a client's / recent caller's number
  const [phone, setPhone] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(phone.trim()), 250); return () => clearTimeout(t); }, [phone]);
  const listId = useId();
  const sq = new URLSearchParams({ ...(search && { q: search }), ...(clientId && { client_id: clientId }) }).toString();
  const phones = useApi<{ phone: string; label: string }[]>(open ? `/api/phones${sq ? `?${sq}` : ""}` : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const assignees: Option[] = [{ value: "", label: "— Unassigned —" }, ...(team.data ?? []).filter((m) => m.is_active).map((m) => ({ value: m.id, label: m.full_name, hint: m.status }))];

  async function save() {
    const dueDate = new Date(due);
    const body = { title, due_at: Number.isNaN(dueDate.getTime()) ? "" : dueDate.toISOString(), client_id: clientId ?? null, call_id: callId ?? null, assigned_to: assignee || null, phone: phone.trim() || null, ...(notify !== "both" && { notify_via: notify }) };
    const r = reminderSchema.safeParse(body);
    const errs: Record<string, string> = r.success ? {} : zodErrors(r.error);
    if (!due) errs.due_at = "Choose when the reminder is due";
    else if (r.success && dueDate.getTime() < Date.now() - 60_000) errs.due_at = "Due date must be in the future";
    else if (r.success && dueDate.getTime() > Date.now() + 366 * 86400_000) errs.due_at = "Due date must be within the next year";
    if (Object.keys(errs).length) return setErrors(errs);
    setBusy(true);
    try {
      await apiFetch("/api/reminders", { body });
      toast.success("Reminder created");
      setTitle(""); setPhone(""); setErrors({});
      onSaved(); onClose();
    } catch (e) {
      setErrors((e as ApiError).fields ?? {});
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <Modal open={open} onClose={onClose} title="New reminder" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Create</Button></>}>
      <div className="space-y-4">
        <Field label="Title" error={errors.title} required><input className={`input ${errors.title ? "input-error" : ""}`} maxLength={200} placeholder="e.g. Send GST return copy" value={title}
          onChange={(e) => { setTitle(e.target.value); setErrors((x) => ({ ...x, title: "" })); }}
          onBlur={() => title && title.trim().length < 2 && setErrors((x) => ({ ...x, title: "Title must be at least 2 characters" }))} autoFocus />
          <span className="mt-1 flex justify-end"><CharCount value={title} max={200} /></span></Field>
        <Field label="Due" error={errors.due_at} required><input type="datetime-local" className={`input ${errors.due_at ? "input-error" : ""}`} value={due} min={localInput(new Date())} max={localInput(new Date(Date.now() + 365 * 86400_000))} onChange={(e) => { setDue(e.target.value); setErrors((x) => ({ ...x, due_at: "" })); }} /></Field>
        <Field label="Phone to call back" error={errors.phone} hint={callId || clientId ? "Optional: empty uses the call's or the client's number" : "Type a number, or start typing a name or number to pick one"}>
          <div className="group relative">
            <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-brand-600" />
            <input className={`input pl-10 ${errors.phone ? "input-error" : ""}`} list={listId} inputMode="tel" autoComplete="off" maxLength={40}
              placeholder="98765 43210 or a client's name" value={phone}
              onChange={(e) => {
                // picking a suggestion puts "label · +91 98…" in the box: keep only the number
                const v = e.target.value, hit = (phones.data ?? []).find((p) => p.label === v);
                setPhone(hit ? hit.phone : v); setErrors((x) => ({ ...x, phone: "" }));
              }} />
            <datalist id={listId}>
              {(phones.data ?? []).map((p) => <option key={p.phone} value={p.label} />)}
            </datalist>
          </div>
        </Field>
        <Field label="Assign to" error={errors.assigned_to}>
          <Select value={assignee} onChange={setAssignee} options={assignees} aria-label="Assign to" searchPlaceholder="Search team…" />
        </Field>
        {user.whatsapp && (
          <Field label="Notify" hint="WhatsApp goes to the assignee's mobile (Team page) when the reminder is due">
            <Select value={notify} onChange={(v) => setNotify(v as typeof notify)} aria-label="Notify"
              options={[{ value: "both", label: "In the app and on WhatsApp" }, { value: "in_app", label: "In the app only" }, { value: "whatsapp", label: "WhatsApp only" }]} />
          </Field>
        )}
      </div>
    </Modal>
  );
}
