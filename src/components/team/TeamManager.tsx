"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Pencil, Plus, Power, Search, Trash2 } from "lucide-react";
import { Avatar, Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Field, Loading, Modal, Pagination, StatusDot, cx, enter, statusTone, useToast } from "../common/ui";
import { usePagination } from "@/hooks/usePagination";
import { useOpenItem } from "../common/MasterDetail";
import { fmtDateTime } from "@/lib/utils/date";
import type { EnrichedCall } from "@/lib/services/call.service";
import { apiFetch, ApiError, useApi } from "@/hooks/useApi";
import { useUser } from "../layout/UserContext";
import { teamMemberSchema } from "@/lib/validations";
import { MultiSelect, PhoneInput, Select, fieldError, phoneError, phoneHint, zodErrors, type Option } from "../common/form";
import { ROLE_LABELS } from "@/lib/constants";
import { formatPhone } from "@/lib/utils/phone";
import type { Department, EmployeeDirectoryEntry, TeamMember } from "@/types";
import { MemberStickyClients } from "../sticky/StickyClients";
import { deptLabel } from "@/lib/utils/dept-label";

type Row = TeamMember & { departments: { id: string; name: string; ivr_key: number | null }[] };
const STATUS_OPTS: Option[] = [{ value: "available", label: "Available" }, { value: "busy", label: "Busy" }, { value: "offline", label: "Offline" }];
const ROLE_OPTS: Option[] = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));
const blank = { employee_id: "", full_name: "", email: "", phone: "", role: "agent", status: "offline", is_crm_desk: false, is_active: true };

/** Members matching a search: name, email, phone (digits), extension, role, department, status. */
export function filterMembers<T extends Pick<Row, "full_name" | "email" | "phone" | "extension" | "role" | "status" | "departments">>(rows: T[], search: string): T[] {
  const s = search.trim().toLowerCase();
  if (!s) return rows;
  const digits = s.replace(/\D/g, "");
  return rows.filter((m) =>
    [m.full_name, m.email, m.extension, ROLE_LABELS[m.role], m.status, ...m.departments.map((d) => d.name)].some((v) => v?.toLowerCase().includes(s)) ||
    (digits.length >= 3 && !!m.phone?.includes(digits)));
}

export function TeamManager() {
  const { can, user } = useUser();
  const toast = useToast();
  const q = useApi<Row[]>("/api/team");
  // search members by name, email, phone, extension, role, department or status (2026-12-01)
  const [search, setSearch] = useState("");
  const shown = q.data ? filterMembers(q.data, search) : undefined;
  const pg = usePagination(shown, { pageSize: 25, resetKey: search.trim().toLowerCase() });
  const linkable = can("team:write") && user.mode === "supabase";
  const employees = useApi<EmployeeDirectoryEntry[]>(linkable ? "/api/team?employees=1" : null);
  const [edit, setEdit] = useState<Row | "new" | null>(null);
  const [v, setV] = useState<typeof blank>(blank);
  const [deptIds, setDeptIds] = useState<string[]>([]);
  // departments a member can belong to (key 2 "missed call" has no fixed members)
  const depts = useApi<Department[]>(edit ? "/api/departments" : null);
  const assignable = (depts.data ?? []).filter((d) => d.kind !== "missed_call");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const admin = can("team:write");
  const [openId, setOpen] = useOpenItem();

  const open = (r: Row | "new") => {
    setEdit(r); setErrors({});
    setDeptIds(r === "new" ? [] : r.departments.map((d) => d.id));
    setV(r === "new" ? blank : { employee_id: r.employee_id ?? "", full_name: r.full_name, email: r.email ?? "", phone: r.phone ?? "", role: r.role, status: r.status, is_crm_desk: r.is_crm_desk, is_active: r.is_active });
  };
  const pickEmployee = (id: string) => {
    const e = employees.data?.find((x) => x.id === id);
    setV({ ...v, employee_id: id, ...(e && { full_name: e.name, email: e.email ?? "", phone: e.phone ?? v.phone }) });
  };
  async function save() {
    const body = { ...v, employee_id: v.employee_id || null, department_ids: deptIds };
    const parsed = teamMemberSchema.safeParse(body);
    if (!parsed.success) return setErrors(zodErrors(parsed.error));
    // the same person / number must not be on the team twice
    const others = (q.data ?? []).filter((m) => edit === "new" || m.id !== (edit as Row).id);
    const email = parsed.data.email, phone = parsed.data.phone;
    const dupEmail = email && others.find((m) => m.email?.toLowerCase() === email);
    const dupPhone = phone && others.find((m) => m.phone === phone);
    if (dupEmail || dupPhone) return setErrors({
      ...(dupEmail && { email: `Already used by ${dupEmail.full_name}` }),
      ...(dupPhone && { phone: `Already used by ${dupPhone.full_name}` }),
    });
    setBusy(true);
    try {
      await apiFetch(edit === "new" ? "/api/team" : `/api/team?id=${(edit as Row).id}`, { method: edit === "new" ? "POST" : "PATCH", body });
      toast.success(edit === "new" ? "Team member added" : "Team member updated");
      depts.reload();
      setEdit(null); q.reload();
    } catch (e) { setErrors((e as ApiError).fields); toast.error((e as Error).message); } finally { setBusy(false); }
  }
  async function setActive(m: Row, active: boolean) {
    try {
      await apiFetch(`/api/team?id=${m.id}`, { method: "PATCH", body: { is_active: active } });
      toast.success(active ? `${m.full_name} reactivated` : `${m.full_name} deactivated - no longer rung or able to sign in`);
      q.reload();
    } catch (e) { toast.error((e as Error).message); }
  }
  async function remove(m: Row) {
    try {
      await apiFetch(`/api/team?id=${m.id}`, { method: "DELETE" });
      toast.success(`${m.full_name} removed`);
      q.reload();
    } catch (e) { toast.error((e as Error).message); }
  }
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setV({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : k === "email" ? e.target.value.replace(/\s/g, "") : e.target.value });
    setErrors((x) => ({ ...x, [k]: "" }));
  };
  const put = (k: keyof typeof blank, value: string) => { setV({ ...v, [k]: value }); setErrors((x) => ({ ...x, [k]: "" })); };
  const blur = (k: keyof typeof blank) => setErrors((x) => ({ ...x, [k]: k === "phone" ? phoneError(v.phone) : fieldError(teamMemberSchema, { ...v, employee_id: v.employee_id || null }, k) }));
  const employeeOptions: Option[] = [{ value: "", label: "Not linked" }, ...(employees.data ?? [])
    .filter((e) => e.status === "Active" && (!e.team_member_id || e.id === v.employee_id))
    .map((e) => ({ value: e.id, label: `${e.name}${e.auth_user_id ? "" : " (no login)"}`, hint: [e.departments.slice(0, 2).join(", "), e.email].filter(Boolean).join(" · "), keywords: `${e.email ?? ""} ${e.phone ?? ""}` }))];

  const opened = q.data?.find((m) => m.id === openId) ?? null;
  const actions = (m: Row) => admin && (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={() => open(m)}><Pencil className="h-3 w-3" />Edit</Button>
      <ConfirmButton size="sm" variant="ghost" aria-label={m.is_active ? `Deactivate ${m.full_name}` : `Reactivate ${m.full_name}`}
        message={m.is_active ? `Deactivate ${m.full_name}? They will not be rung and cannot sign in. History is kept.` : `Reactivate ${m.full_name}?`}
        onConfirm={() => setActive(m, !m.is_active)}><Power className={m.is_active ? "h-3 w-3" : "h-3 w-3 text-emerald-600"} />{m.is_active ? "Deactivate" : "Reactivate"}</ConfirmButton>
      {m.id !== user.memberId && (
        <ConfirmButton size="sm" variant="ghost" aria-label={"Delete " + m.full_name}
          message={"Delete " + m.full_name + "? Only possible if they have no calls, notes or reminders - otherwise deactivate them."}
          onConfirm={async () => { await remove(m); setOpen(null); }}><Trash2 className="h-3 w-3 text-rose-600" /><span className="text-rose-600">Delete</span></ConfirmButton>
      )}
    </div>
  );

  const list = (
    <Card title={"Team (" + (search.trim() && shown ? shown.length + " of " : "") + (q.data?.length ?? 0) + ")"} actions={admin && <Button size="sm" onClick={() => open("new")}><Plus className="h-3 w-3" />Add member</Button>}>
      {!admin && <p className="mb-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">Only TeleCRM admins can add, edit or remove team members. SKA OS workspace admins are TeleCRM admins - ask one to sign in, or to make you an admin here.</p>}
      {!!q.data?.length && (
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Search name, email, phone, extension, department…" value={search} maxLength={50}
            onChange={(e) => setSearch(e.target.value)} aria-label="Search members" />
        </div>
      )}
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : q.loading ? <Loading rows={6} /> : !q.data?.length ? <Empty title="No team members" /> : !shown?.length ? <Empty title="No one matches" hint="Try another name, number or department." /> : (
        <>
          <div className="table-bleed">
            <table className="table">
              <thead><tr><th>Member</th><th>Role</th><th>Departments</th><th>Mobile</th><th>Ext</th><th>Status</th><th className="sr-only">Open</th></tr></thead>
              <tbody key={pg.page + "-" + pg.pageSize}>{pg.rows.map((m, i) => (
                <tr key={m.id} {...enter(i)} onClick={() => setOpen(m.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpen(m.id); }}
                  className={cx("cursor-pointer transition hover:bg-brand-50/50 focus-visible:bg-brand-50/50 focus-visible:outline-none", !m.is_active && "opacity-60")} aria-label={"Open " + m.full_name}>
                  <td>
                    <span className="flex items-center gap-3">
                      <Avatar name={m.full_name} size="sm"><StatusDot status={m.status} className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-white" /></Avatar>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 whitespace-nowrap font-semibold">{m.full_name}{!m.is_active && <Badge>inactive</Badge>}</span>
                        <span className="block max-w-56 truncate text-xs text-slate-500">{m.email ?? "no email"}</span>
                      </span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap">{ROLE_LABELS[m.role]}{m.is_crm_desk && <Badge tone="indigo" className="ml-1.5">CRM desk</Badge>}</td>
                  <td><span className="block max-w-64 truncate text-sm text-slate-600" title={m.departments.map((d) => d.name).join(", ")}>{m.departments.map((d) => d.name).join(", ") || "—"}</span></td>
                  <td className="whitespace-nowrap font-mono text-[13px]">{m.phone ? formatPhone(m.phone) : <span className="font-sans text-xs text-amber-700">not set</span>}</td>
                  <td className="font-mono text-[13px]">{m.extension ?? "—"}</td>
                  <td><Badge tone={statusTone(m.status)}>{m.status}</Badge></td>
                  <td className="text-right"><ChevronRight className="ml-auto h-4 w-4 text-slate-400" /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pagination p={pg} noun="members" />
        </>
      )}
    </Card>
  );

  const detail = opened && (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <Avatar name={opened.full_name} size="lg">
          <StatusDot status={opened.status} className="absolute bottom-0 right-0 rounded-full ring-2 ring-white" />
        </Avatar>
        <div className="min-w-0">
          <h2 className="truncate font-display text-2xl font-medium leading-tight">{opened.full_name}</h2>
          <p className="text-sm text-slate-500">{ROLE_LABELS[opened.role]}{opened.email && " · " + opened.email}</p>
        </div>
      </div>
      {actions(opened)}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 rounded-2xl border border-slate-100 bg-slate-50/60 p-4 text-sm">
        <dt className="text-slate-500">Availability</dt><dd><Badge tone={statusTone(opened.status)}>{opened.status}</Badge></dd>
        <dt className="text-slate-500">Mobile</dt><dd className="font-mono text-[13px]">{opened.phone ? formatPhone(opened.phone) : <span className="font-sans text-amber-700">Not set: calls cannot be put through</span>}</dd>
        <dt className="text-slate-500">Extension</dt><dd className="font-mono text-[13px]">{opened.extension ?? "—"}</dd>
        <dt className="text-slate-500">CRM desk</dt><dd>{opened.is_crm_desk ? "Yes, rung as the fallback" : "No"}</dd>
        <dt className="text-slate-500">Account</dt><dd>{opened.is_active ? (opened.employee_id ? "Active, linked to SKA OS" : "Active, not linked (cannot sign in)") : "Deactivated"}</dd>
        <dt className="text-slate-500">Departments</dt>
        <dd><div className="flex flex-wrap gap-1">{opened.departments.length ? opened.departments.map((d) => <Badge key={d.id} tone="blue">{deptLabel(d)}</Badge>) : "—"}</div></dd>
      </dl>
      <MemberStickyClients key={`s-${opened.id}`} memberId={opened.id} />
      <MemberCalls key={opened.id} memberId={opened.id} />
    </div>
  );

  return (
    <>
      {/* 2026-12-02: a full-width table; a member's details open in a pop-up (was a list with a side panel) */}
      {list}
      <Modal size="lg" open={!!openId && edit === null} onClose={() => setOpen(null)} title={opened ? "Team member" : q.loading ? "Loading…" : "Member not found"}>
        {detail || (!q.loading && <Empty title="Member not found" hint="They may have been removed." />)}
      </Modal>
      <Modal open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "Add team member" : "Edit team member"}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          {linkable && (
            <div className="sm:col-span-2">
              <Field label="SKA OS employee" error={errors.employee_id} hint="Links the TeleCRM profile to the employee login. Unlinked members can be dialled but cannot sign in.">
                <Select value={v.employee_id} onChange={pickEmployee} options={employeeOptions} placeholder="Not linked" searchPlaceholder="Search name, department, email…" aria-label="SKA OS employee" />
              </Field>
            </div>
          )}
          <Field label="Full name" error={errors.full_name} required><input className={`input ${errors.full_name ? "input-error" : ""}`} maxLength={80} autoComplete="name" value={v.full_name} onChange={set("full_name")} onBlur={() => blur("full_name")} /></Field>
          <Field label="Email" error={errors.email}><input className={`input ${errors.email ? "input-error" : ""}`} type="email" maxLength={254} autoComplete="email" placeholder="name@singlekeyadvisory.com" value={v.email} onChange={set("email")} onBlur={() => v.email && blur("email")} /></Field>
          <Field label="Phone (for routing)" error={errors.phone} hint={phoneHint(v.phone) ?? "Number the telephony provider rings"}><PhoneInput value={v.phone} invalid={!!errors.phone} onChange={(p) => put("phone", p)} onBlur={() => blur("phone")} /></Field>
          <Field label="Role" error={errors.role}><Select value={v.role} onChange={(r) => put("role", r)} options={ROLE_OPTS} invalid={!!errors.role} aria-label="Role" /></Field>
          <Field label="Availability"><Select value={v.status} onChange={(st) => put("status", st)} options={STATUS_OPTS} aria-label="Availability" /></Field>
          <div className="flex flex-col justify-end gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.is_crm_desk} onChange={set("is_crm_desk")} />CRM desk fallback</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.is_active} onChange={set("is_active")} />Active</label>
          </div>
          <div className="sm:col-span-2">
            <span className="label">Departments <span className="font-normal text-slate-500">— callers pressing these IVR keys can reach this member</span></span>
            {depts.loading && !depts.data ? <p className="text-xs text-slate-500">Loading departments…</p> : (
              <MultiSelect value={deptIds} onChange={(ids) => { setDeptIds(ids); setErrors((e) => ({ ...e, department_ids: "" })); }} max={20}
                invalid={!!errors.department_ids} aria-label="Departments" placeholder="Select a department to add…"
                options={assignable.map((d) => ({ value: d.id, label: `${deptLabel(d)}${d.is_active ? "" : " (off)"}`, hint: d.kind === "crm" ? "CRM desk (key 1)" : `IVR key ${d.ivr_key}`, keywords: String(d.ivr_key) }))} />
            )}
            {errors.department_ids && <p className="fade-in mt-1 text-xs text-rose-600">{errors.department_ids}</p>}
            {!v.is_active && deptIds.length > 0 && <p className="mt-1 text-xs text-amber-700">Inactive members stay listed in their departments but are never rung.</p>}
          </div>
        </div>
      </Modal>
    </>
  );
}

/** The member's latest calls (each links to the call). */
function MemberCalls({ memberId }: { memberId: string }) {
  const calls = useApi<EnrichedCall[]>("/api/calls?agent=" + encodeURIComponent(memberId) + "&limit=8");
  return (
    <section>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Recent calls</p>
      {calls.error ? <ErrorBox message={calls.error} onRetry={calls.reload} /> : calls.loading ? <Loading rows={3} /> : !calls.data?.length ? <p className="text-sm text-slate-500">No calls yet.</p> : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-100">
          {calls.data.map((c) => (
            <li key={c.id}>
              <Link href={"/calls/" + c.id} className="flex items-center gap-3 px-3 py-2 text-sm transition hover:bg-slate-50">
                <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{c.client_name ?? "Unknown"}</b> <span className="text-slate-500">· {fmtDateTime(c.started_at)}</span></span>
                <Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
