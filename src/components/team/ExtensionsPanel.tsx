"use client";
import { useState } from "react";
import { Hash, RotateCcw, Save, Search } from "lucide-react";
import { apiFetch, useApi } from "@/hooks/useApi";
import { Avatar, Badge, Button, Card, Empty, ErrorBox, Loading, Pagination, enter, useToast } from "@/components/common/ui";
import { usePagination } from "@/hooks/usePagination";
import { useUser } from "@/components/layout/UserContext";
import type { TeamMember } from "@/types";

const EXT = /^[0-9]{2,6}$/;

/** What each changed row will become, and the problems with the whole set (2026-12-01). */
export function planExtensions(members: Pick<TeamMember, "id" | "full_name" | "extension">[], draft: Record<string, string>) {
  const next = new Map(members.map((m) => [m.id, (draft[m.id] ?? m.extension ?? "").trim()]));
  const changed = members.filter((m) => next.get(m.id) !== (m.extension ?? ""));
  const errors: Record<string, string> = {};
  for (const m of changed) {
    const ext = next.get(m.id)!;
    if (ext && !EXT.test(ext)) { errors[m.id] = "2–6 digits"; continue; }
    const dup = ext && members.find((x) => x.id !== m.id && next.get(x.id) === ext);
    if (dup) errors[m.id] = `Also given to ${dup.full_name}`;
  }
  return { changed: changed.map((m) => ({ member: m, extension: next.get(m.id) || null })), errors };
}

/**
 * Extension per agent (tab on Team). Edit any number of rows, then one "Save changes" saves them
 * all (2026-12-01; before, every row had its own Save). Search by name or extension. Swapping two
 * extensions works: the changed rows are cleared first, then set.
 */
export function ExtensionsPanel() {
  const { can } = useUser();
  const toast = useToast();
  const q = useApi<TeamMember[]>("/api/team");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const admin = can("extensions:write");
  const active = (q.data ?? []).filter((m) => m.is_active);
  const s = search.trim().toLowerCase();
  const shown = s ? active.filter((m) => m.full_name.toLowerCase().includes(s) || (m.extension ?? "").includes(s) || (draft[m.id] ?? "").includes(s)) : active;
  const pg = usePagination(q.data ? shown : undefined, { pageSize: 25, resetKey: s });
  const plan = planExtensions(active, draft);
  const count = plan.changed.length;

  async function saveAll() {
    if (Object.keys(plan.errors).length) { setErrors(plan.errors); return toast.error("Fix the marked extensions first"); }
    if (!count) return;
    setSaving(true);
    const failed: Record<string, string> = {};
    try {
      // 1) clear the changed rows that had a number, so swaps don't collide; 2) set the new numbers
      for (const { member } of plan.changed.filter((c) => c.member.extension && c.extension)) {
        await apiFetch("/api/extensions", { method: "PUT", body: { team_member_id: member.id, extension: null } }).catch((e) => { failed[member.id] = (e as Error).message; });
      }
      for (const { member, extension } of plan.changed) {
        if (failed[member.id]) continue;
        await apiFetch("/api/extensions", { method: "PUT", body: { team_member_id: member.id, extension } }).catch((e) => { failed[member.id] = (e as Error).message; });
      }
      const ok = count - Object.keys(failed).length;
      if (ok) toast.success(`${ok} extension${ok === 1 ? "" : "s"} saved`);
      if (Object.keys(failed).length) toast.error("Some extensions could not be saved");
      setErrors(failed);
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => failed[id])));
      q.reload();
    } finally { setSaving(false); }
  }

  const saveBar = admin && (
    <div className="flex flex-wrap items-center gap-2">
      {count > 0 && <Badge tone="amber">{count} unsaved</Badge>}
      <Button size="sm" variant="ghost" disabled={!count || saving} onClick={() => { setDraft({}); setErrors({}); }}><RotateCcw className="h-3 w-3" />Undo</Button>
      <Button size="sm" loading={saving} disabled={!count} onClick={saveAll}><Save className="h-3 w-3" />Save changes</Button>
    </div>
  );

  return (
    <>
      {!admin && <p className="mb-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">Only TeleCRM admins can change extensions.</p>}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={`Extensions (${active.length})`} actions={saveBar}>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input pl-9" placeholder="Search name or extension…" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={50} aria-label="Search agents" />
          </div>
          {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : q.loading ? <Loading rows={6} /> : !shown.length ? <Empty title="No one matches" hint="Try another name or number." /> : (
            <div className="table-bleed">
              <table className="table">
                <thead><tr><th>Agent</th><th>Extension</th></tr></thead>
                <tbody key={`${pg.page}-${pg.pageSize}`}>{pg.rows.map((m, i) => {
                  const value = draft[m.id] ?? m.extension ?? "";
                  const dirty = value !== (m.extension ?? "");
                  const err = errors[m.id] || (dirty ? plan.errors[m.id] : "");
                  return (
                    <tr key={m.id} {...enter(i)}>
                      <td><span className="flex items-center gap-3 whitespace-nowrap font-semibold"><Avatar name={m.full_name} size="sm" />{m.full_name}</span></td>
                      <td>
                        <span className="flex items-center gap-2">
                          <input className={`input w-32 font-mono ${err ? "input-error" : dirty ? "border-amber-300 bg-amber-50/50" : ""}`} inputMode="numeric" maxLength={6} placeholder="not set" disabled={!admin || saving} aria-label={`Extension for ${m.full_name}`}
                            value={value} onChange={(e) => { setDraft({ ...draft, [m.id]: e.target.value.replace(/\D/g, "") }); setErrors({ ...errors, [m.id]: "" }); }} />
                          {dirty && !err && <span className="text-xs font-semibold text-amber-700">changed</span>}
                        </span>
                        {err && <p className="fade-in mt-1 text-xs text-rose-600">{err}</p>}
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
              <Pagination p={pg} noun="agents" />
            </div>
          )}
          {admin && count > 0 && <div className="mt-3 flex justify-end">{saveBar}</div>}
        </Card>
        <Card title={<span className="flex items-center gap-2"><Hash className="h-4 w-4" />How extensions work</span>}>
          <ul className="space-y-3 text-sm text-slate-600">
            <li>Callers enter the extension at the greeting to ring that agent directly.</li>
            <li>Extensions are <b className="font-semibold text-slate-800">2–6 digits</b>. Single digits are reserved for IVR keys.</li>
            <li>Change as many as you like, then click <b className="font-semibold text-slate-800">Save changes</b> once. Swapping two agents&apos; extensions works.</li>
            <li>If the agent is busy or doesn&apos;t answer, the call moves to the CRM desk.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
