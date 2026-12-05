"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Building2, Hash, Languages, ListTree, Plus, Save, Trash2, Volume2 } from "lucide-react";
import { apiFetch, ApiError, useApi } from "@/hooks/useApi";
import { Badge, Button, Card, ConfirmButton, ErrorBox, Field, Loading, Modal, PageHeader, cx, useToast } from "../common/ui";
import { MultiSelect, Select, type Option } from "../common/form";
import { useUser } from "../layout/UserContext";
import { ivrMenuSchema } from "@/lib/validations";
import { menuText, type IvrActionKind, type MenuOption } from "@/lib/utils/ivr-menu-text";

type Dept = { id: string; name: string; kind: string; ivr_key: number | null; is_active: boolean; members: { id: string; full_name: string }[] };
type Person = { id: string; full_name: string; extension: string | null; has_phone: boolean };
type Data = { options: MenuOption[]; saved: boolean; intro_en: string; intro_hi: string; departments: Dept[]; members: Person[] };

const ACTIONS: { value: IvrActionKind; label: string; hint: string }[] = [
  { value: "crm", label: "CRM desk", hint: "Rings the CRM desk (hold queue if all are busy)" },
  { value: "missed_call", label: "Missed-call callback", hint: "Rings whoever last called this caller, else the CRM desk" },
  { value: "department", label: "A department", hint: "Its sticky agent first, then the team or the CRM desk (Settings)" },
  { value: "member", label: "One person", hint: "Rings that person, then the CRM desk if they don't answer" },
  { value: "voicemail", label: "Voicemail", hint: "The caller leaves a message; a callback reminder is made" },
];

/**
 * IVR Menu page (2026-12-05): everything the phone menu does, set from the UI.
 * Keys 1-9: what each does and the name spoken for it (English / Hindi). The start of the menu.
 * A live preview of what callers hear. Departments: add, rename, members, remove.
 * 0 stays the language switch and extensions (2+ digits + #) always work.
 */
export function IvrMenuEditor() {
  const { can } = useUser();
  const admin = can("settings:write");
  const toast = useToast();
  const q = useApi<Data>("/api/ivr-menu");
  const [intro, setIntro] = useState({ intro_en: "", intro_hi: "" });
  const [options, setOptions] = useState<MenuOption[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!q.data || dirty) return;
    setIntro({ intro_en: q.data.intro_en, intro_hi: q.data.intro_hi });
    setOptions(q.data.options.map((o) => ({ ...o })));
  }, [q.data, dirty]);

  const depts = (q.data?.departments ?? []).filter((d) => d.kind === "department" && d.is_active);
  const people = q.data?.members ?? [];
  const used = new Set(options.map((o) => o.digit));
  const free = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !used.has(d));
  const preview = useMemo(() => ({ en: menuText(intro.intro_en, options, "en"), hi: menuText(intro.intro_hi, options, "hi") }), [intro, options]);

  const change = (i: number, patch: Partial<MenuOption>) => { setDirty(true); setOptions((all) => all.map((o, j) => (j === i ? { ...o, ...patch } : o))); setErrors({}); };
  const add = () => { if (!free.length) return; setDirty(true); setOptions((all) => [...all, { digit: free[0], action: "department", department_id: null, member_id: null, label: "", label_hi: null }]); };
  const remove = (i: number) => { setDirty(true); setOptions((all) => all.filter((_, j) => j !== i)); };

  async function save() {
    const input = { ...intro, options: [...options].sort((a, b) => a.digit - b.digit) };
    const parsed = ivrMenuSchema.safeParse(input);
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const issue of parsed.error.issues) e[issue.path.join(".")] ||= issue.message;
      setErrors(e);
      return toast.error(Object.values(e)[0] ?? "Check the menu");
    }
    setBusy(true);
    try {
      await apiFetch("/api/ivr-menu", { method: "PUT", body: parsed.data });
      toast.success("Menu saved. Callers hear it from the next call; the new wording is recorded in the natural voice within a few minutes.");
      setDirty(false);
      q.reload();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setErrors(e.fields);
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  }

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading rows={6} />;
  const sortedIdx = options.map((o, i) => ({ o, i })).sort((a, b) => a.o.digit - b.o.digit);

  return (
    <>
      <PageHeader title="IVR Menu" subtitle="What each key does on the phone menu, what callers hear, and the departments"
        actions={admin && <Button loading={busy} disabled={!dirty} onClick={save}><Save className="h-4 w-4" />Save menu</Button>} />
      {!q.data.saved && <p className="mb-4 rounded-xl border border-brand-100 bg-brand-50/70 px-3.5 py-2.5 text-sm text-brand-900">This is the menu as it works today. Change anything and click <b>Save menu</b>: from then on the menu is run from this page.</p>}

      <fieldset disabled={!admin} className="grid gap-5 xl:grid-cols-5">
        <div className="space-y-5 xl:col-span-3">
          <Card title={<span className="flex items-center gap-2"><ListTree className="h-4 w-4" />Keys</span>}
            actions={admin && <Button size="sm" variant="secondary" disabled={!free.length} onClick={add}><Plus className="h-3.5 w-3.5" />Add option</Button>}>
            <ul className="space-y-3">
              {sortedIdx.map(({ o, i }) => {
                const err = (f: string) => errors[`options.${i}.${f}`];
                const action = ACTIONS.find((a) => a.value === o.action);
                return (
                  <li key={i} className="rounded-2xl border border-slate-200 bg-white p-3">
                    <div className="grid gap-3 md:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
                      <Field label="Key" error={err("digit")}>
                        <Select value={String(o.digit)} onChange={(v) => change(i, { digit: Number(v) })} aria-label="Key"
                          options={[o.digit, ...free].sort().map((d) => ({ value: String(d), label: String(d) }))} />
                      </Field>
                      <Field label="What it does" hint={action?.hint}>
                        <Select value={o.action} onChange={(v) => change(i, { action: v as IvrActionKind, department_id: null, member_id: null })} aria-label="What the key does"
                          options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))} />
                      </Field>
                      {o.action === "department" ? (
                        <Field label="Department" error={err("department_id")}>
                          <Select value={o.department_id ?? ""} invalid={!!err("department_id")} aria-label="Department" placeholder="— choose —"
                            onChange={(v) => { const d = depts.find((x) => x.id === v); change(i, { department_id: v, label: o.label || d?.name || "" }); }}
                            options={depts.map((d): Option => ({ value: d.id, label: d.name, hint: `${d.members.length} member${d.members.length === 1 ? "" : "s"}` }))} />
                        </Field>
                      ) : o.action === "member" ? (
                        <Field label="Person" error={err("member_id")}>
                          <Select value={o.member_id ?? ""} invalid={!!err("member_id")} aria-label="Person" placeholder="— choose —" searchPlaceholder="Search team…"
                            onChange={(v) => { const m = people.find((x) => x.id === v); change(i, { member_id: v, label: o.label || m?.full_name || "" }); }}
                            options={people.map((m): Option => ({ value: m.id, label: m.full_name, hint: m.has_phone ? (m.extension ? `ext ${m.extension}` : undefined) : "no mobile number" }))} />
                        </Field>
                      ) : <span className="hidden md:block" />}
                      {admin && <Button variant="ghost" size="sm" onClick={() => remove(i)} aria-label={`Remove key ${o.digit}`} className="text-rose-600"><Trash2 className="h-4 w-4" /></Button>}
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      <Field label="Spoken name (English)" error={err("label")} hint={`"For ${o.label || "…"}, press ${o.digit}."`}>
                        <input className={cx("input", err("label") && "input-error")} value={o.label} maxLength={60} onChange={(e) => change(i, { label: e.target.value })} placeholder="e.g. GST" />
                      </Field>
                      <Field label="Spoken name (Hindi)" error={err("label_hi")} hint="Optional. Write it in Hindi script for the Hindi voice">
                        <input className="input" value={o.label_hi ?? ""} maxLength={60} onChange={(e) => change(i, { label_hi: e.target.value || null })} placeholder="e.g. जी एस टी" />
                      </Field>
                    </div>
                  </li>
                );
              })}
            </ul>
            <ul className="mt-4 space-y-1.5 rounded-xl bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
              <li className="flex items-center gap-2"><Languages className="h-3.5 w-3.5" /><b>0</b> switches between English and Hindi (wording in Settings → IVR messages).</li>
              <li className="flex items-center gap-2"><Hash className="h-3.5 w-3.5" />An <b>extension</b> (2+ digits, then #) rings that person directly (Team → Extensions).</li>
            </ul>
          </Card>

          <Card title="Start of the menu" >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="English" error={errors.intro_en}>
                <textarea className={cx("input min-h-24", errors.intro_en && "input-error")} maxLength={400} value={intro.intro_en} onChange={(e) => { setDirty(true); setIntro({ ...intro, intro_en: e.target.value }); }} />
              </Field>
              <Field label="Hindi" error={errors.intro_hi} hint="Hindi script reads best in the Hindi voice">
                <textarea className={cx("input min-h-24", errors.intro_hi && "input-error")} maxLength={400} value={intro.intro_hi} onChange={(e) => { setDirty(true); setIntro({ ...intro, intro_hi: e.target.value }); }} />
              </Field>
            </div>
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-2">
          <Card title={<span className="flex items-center gap-2"><Volume2 className="h-4 w-4" />What callers hear</span>}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">English</p>
            <p className="mt-1 rounded-xl bg-brand-50/60 px-3 py-2 text-sm text-slate-800">{preview.en}</p>
            <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Hindi (after 0)</p>
            <p className="mt-1 rounded-xl bg-brand-50/60 px-3 py-2 text-sm text-slate-800">{preview.hi}</p>
            <p className="mt-3 text-xs text-slate-500">Short forms like GST, MIS or ROC are spelled out letter by letter on the phone.</p>
          </Card>
          <DepartmentsCard depts={(q.data.departments ?? []).filter((d) => d.kind === "department")} people={people} admin={admin} onChange={q.reload} />
        </div>
      </fieldset>
    </>
  );
}

/** Departments: add, rename, members, remove (switched off, kept for call history). */
function DepartmentsCard({ depts, people, admin, onChange }: { depts: Dept[]; people: Person[]; admin: boolean; onChange: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(""), [err, setErr] = useState("");
  const [edit, setEdit] = useState<Dept | null>(null);
  const [form, setForm] = useState({ name: "", members: [] as string[] });
  const active = depts.filter((d) => d.is_active), removed = depts.filter((d) => !d.is_active);

  async function create() {
    const n = name.trim();
    if (n.length < 2 || n.length > 60) return setErr("2 to 60 characters");
    if (depts.some((d) => d.name.toLowerCase() === n.toLowerCase())) return setErr("A department with this name already exists");
    try { await apiFetch("/api/departments", { method: "POST", body: { name: n } }); setName(""); setErr(""); toast.success(`${n} added. Point a key to it in the menu to make it reachable.`); onChange(); }
    catch (e) { toast.error((e as Error).message); }
  }
  async function saveEdit() {
    if (!edit) return;
    try {
      if (form.name.trim() !== edit.name) await apiFetch(`/api/departments?id=${edit.id}`, { method: "PATCH", body: { name: form.name.trim() } });
      await apiFetch("/api/departments", { method: "PUT", body: { department_id: edit.id, member_ids: form.members } });
      toast.success("Department saved"); setEdit(null); onChange();
    } catch (e) { toast.error((e as Error).message); }
  }
  async function setActive(d: Dept, is_active: boolean) {
    try { await apiFetch(`/api/departments?id=${d.id}`, { method: "PATCH", body: { is_active } }); toast.success(is_active ? `${d.name} restored` : `${d.name} removed`); onChange(); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Card title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4" />Departments</span>}>
      <ul className="divide-y divide-slate-100">
        {active.map((d) => (
          <li key={d.id} className="flex items-center gap-2 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <b className="font-semibold">{d.name}</b>
              <span className="block text-xs text-slate-500">{d.members.length ? d.members.map((m) => m.full_name).join(", ") : "No members yet"}</span>
            </span>
            {d.ivr_key ? <Badge tone="indigo">key {d.ivr_key}</Badge> : <Badge tone="amber">not in menu</Badge>}
            {admin && <Button size="sm" variant="secondary" onClick={() => { setEdit(d); setForm({ name: d.name, members: d.members.map((m) => m.id) }); }}>Edit</Button>}
            {admin && !d.ivr_key && <ConfirmButton size="sm" variant="ghost" message={`Remove ${d.name}? Its calls keep their history.`} onConfirm={() => setActive(d, false)}><Trash2 className="h-3.5 w-3.5" /></ConfirmButton>}
          </li>
        ))}
      </ul>
      {admin && (
        <div className="mt-3 flex gap-2">
          <input className={cx("input", err && "input-error")} placeholder="New department, e.g. Payroll" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setErr(""); }} onKeyDown={(e) => e.key === "Enter" && create()} aria-label="New department name" />
          <Button variant="secondary" onClick={create}><Plus className="h-4 w-4" />Add</Button>
        </div>
      )}
      {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
      <p className="mt-3 text-xs text-slate-500">A department in the menu can&apos;t be removed: change its key in the menu first.</p>
      {removed.length > 0 && (
        <details className="mt-3 text-sm"><summary className="cursor-pointer text-xs font-semibold text-slate-500">Removed ({removed.length})</summary>
          <ul className="mt-2 space-y-1">{removed.map((d) => <li key={d.id} className="flex items-center justify-between gap-2"><span className="text-slate-500">{d.name}</span>{admin && <Button size="sm" variant="ghost" onClick={() => setActive(d, true)}>Restore</Button>}</li>)}</ul>
        </details>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit ${edit?.name ?? ""}`}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={saveEdit}>Save</Button></>}>
        <div className="space-y-4">
          <Field label="Name"><input className="input" value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Members" hint="They are rung for this department (sticky agent first)">
            <MultiSelect value={form.members} onChange={(members) => setForm({ ...form, members })} aria-label="Members" max={50}
              options={people.map((m) => ({ value: m.id, label: m.full_name, hint: m.has_phone ? undefined : "no mobile number" }))} />
          </Field>
          <p className="text-xs text-slate-500">If you rename it, also change its spoken name in the menu. <Link className="link" href="/team?tab=departments">Team → Departments</Link> shows the same list.</p>
        </div>
      </Modal>
    </Card>
  );
}
