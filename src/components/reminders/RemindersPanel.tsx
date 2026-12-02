"use client";
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { AlarmClock, Bell, Check, PhoneCall, Plus, X } from "lucide-react";
import { apiFetch, useApi } from "@/hooks/useApi";
import { Badge, Button, Card, Empty, ErrorBox, FilterPills, Loading, Pagination, cx, statusTone, useToast } from "@/components/common/ui";
import { ListRow, MasterDetail, MasterList, useOpenItem } from "@/components/common/MasterDetail";
import { usePagination } from "@/hooks/usePagination";
import { ReminderForm } from "@/components/reminders/ReminderForm";
import { ClientPreview } from "@/components/clients/ClientList";
import { useUser } from "@/components/layout/UserContext";
import { dueGroup, dueIn, fmtDateTime } from "@/lib/utils/date";
import { formatPhone } from "@/lib/utils/phone";
import { CallBackButton, DesktopAlertsToggle, useLiveReminders, type ReminderRow as Row } from "./LiveReminders";

/** Reminders: list on the left, the selected reminder (and its client) on the right. Refreshes every 20 s. */
export function RemindersPanel() {
  const { user } = useUser();
  const toast = useToast();
  const [status, setStatus] = useState("pending"), [mine, setMine] = useState(Boolean(user.memberId));
  const [creating, setCreating] = useState(false);
  const [openId, setOpen] = useOpenItem();
  const qs = new URLSearchParams({ ...(status && { status }), ...(mine && { mine: "1" }) }).toString();
  const q = useApi<Row[]>(`/api/reminders?${qs}`, 20_000);
  const live = useLiveReminders();
  const pg = usePagination(q.data, { resetKey: qs, pageSize: 25 });
  // re-render once a minute so "Overdue" moves without a reload
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);
  // a reminder closed elsewhere (e.g. by an answered callback) shows up here at once
  const { reload } = q;
  useEffect(() => { void reload(); }, [live.pending.length, reload]);
  const update = async (id: string, s: string) => {
    try { await apiFetch("/api/reminders", { method: "PATCH", body: { id, status: s } }); toast.success(`Reminder ${s}`); q.reload(); void live.reload(); } catch (e) { toast.error((e as Error).message); }
  };
  const grouped = status === "pending" && now;
  const opened = q.data?.find((r) => r.id === openId) ?? null;
  const isOverdue = (r: Row) => r.status === "pending" && !!now && new Date(r.due_at) <= now;

  const list = (
    <Card>
      <div className="mb-4 space-y-3">
        <div className="flex items-center gap-2">
          <FilterPills value={status} onChange={setStatus} options={["pending", "done", "cancelled", ""].map((s) => ({ value: s, label: s || "all" }))} />
          <Button size="sm" className="ml-auto" onClick={() => setCreating(true)}><Plus className="h-3 w-3" />New</Button>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {user.memberId && <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-600"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />Only mine</label>}
          <div className="ml-auto"><DesktopAlertsToggle /></div>
        </div>
      </div>
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : q.loading ? <Loading /> : !q.data?.length ? <Empty title="Nothing here" hint="No reminders match this filter." /> : (
        <>
          <MasterList key={`${pg.page}-${pg.pageSize}`}>
            {pg.rows.map((r, i) => {
              const overdue = isOverdue(r);
              const group = grouped ? dueGroup(r.due_at, now) : null;
              const header = group && (i === 0 || dueGroup(pg.rows[i - 1].due_at, now!) !== group);
              return (
                <Fragment key={r.id}>
                  {header && <li className={cx("px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide first:pt-0", group === "Overdue" ? "text-rose-600" : "text-slate-500")}>{group}</li>}
                  <ListRow selected={openId === r.id} onSelect={() => setOpen(r.id)} style={{ "--i": i } as React.CSSProperties}
                    trailing={r.status === "pending" && (r.phone || r.client_id) ? <CallBackButton reminder={r} onPlaced={q.reload} /> : undefined} className={cx(overdue && openId !== r.id && "bg-rose-50/40")}>
                    <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-xl", overdue ? "bg-rose-100 text-rose-600" : "bg-brand-50 text-brand-600")}>
                      {overdue ? <AlarmClock className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-semibold">{r.title}</span>
                        {r.status !== "pending" && <Badge tone={statusTone(r.status)} className="ml-auto">{r.status}</Badge>}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-slate-500">
                        <span className={overdue ? "font-semibold text-rose-600" : ""}>{now && r.status === "pending" ? dueIn(r.due_at, now.getTime()).label : fmtDateTime(r.due_at)}</span>
                        {r.client_name && ` · ${r.client_name}`}{r.phone && ` · ${formatPhone(r.phone)}`} · {r.assigned_name ?? "Unassigned"}
                      </span>
                    </span>
                  </ListRow>
                </Fragment>
              );
            })}
          </MasterList>
          <Pagination p={pg} noun="reminders" />
        </>
      )}
    </Card>
  );

  const detail = opened && (
    <div className="space-y-5">
      <div className={cx("rounded-2xl border p-4", isOverdue(opened) ? "border-rose-200 bg-rose-50/50" : "border-slate-100 bg-slate-50/60")}>
        <div className="flex items-start gap-3">
          <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-xl", isOverdue(opened) ? "bg-rose-100 text-rose-600" : "bg-brand-50 text-brand-600")}>
            {isOverdue(opened) ? <AlarmClock className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-medium leading-snug">{opened.title}</h2>
            <p className={cx("mt-1 text-sm", isOverdue(opened) ? "font-semibold text-rose-600" : "text-slate-600")}>
              {isOverdue(opened) ? "Overdue · " : ""}{fmtDateTime(opened.due_at)}{now && opened.status === "pending" && ` (${dueIn(opened.due_at, now.getTime()).label})`}
            </p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-slate-500">Status</dt><dd><Badge tone={statusTone(opened.status)}>{opened.status}</Badge></dd>
          <dt className="text-slate-500">Assigned to</dt><dd>{opened.assigned_name ?? "Unassigned"}</dd>
          {opened.phone && <><dt className="text-slate-500">Phone</dt><dd className="font-mono text-[13px]">{formatPhone(opened.phone)}</dd></>}
          <dt className="text-slate-500">Source</dt><dd>{opened.source === "manual" ? "Added by hand" : <Badge tone="amber">{opened.source.replace("_", " ")}</Badge>}</dd>
          <dt className="text-slate-500">WhatsApp</dt>
          <dd>{opened.notify_error ? <span title={opened.notify_error}><Badge tone="red">{opened.notified_at ? "Not sent" : "Retrying"}</Badge></span> : opened.notified_at ? <Badge tone="green">Sent {fmtDateTime(opened.notified_at)}</Badge> : "—"}</dd>
          {(opened.call_id || opened.callback_call_id) && <>
            <dt className="text-slate-500">Calls</dt>
            <dd className="flex flex-wrap gap-3">
              {opened.call_id && <Link className="link" href={`/calls/${opened.call_id}`}>Original call</Link>}
              {opened.callback_call_id && <Link className="link inline-flex items-center gap-1" href={`/calls/${opened.callback_call_id}`}><PhoneCall className="h-3 w-3" />Called back</Link>}
            </dd>
          </>}
        </dl>
        {opened.status === "pending" && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200/70 pt-4">
            <CallBackButton reminder={opened} onPlaced={q.reload} />
            <Button size="sm" variant="success" onClick={() => update(opened.id, "done")}><Check className="h-3 w-3" />Mark done</Button>
            <Button size="sm" variant="ghost" onClick={() => update(opened.id, "cancelled")}><X className="h-3 w-3" />Cancel</Button>
          </div>
        )}
      </div>
      {opened.client_id
        ? <section><p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Client</p><ClientPreview key={opened.client_id} id={opened.client_id} /></section>
        : <p className="text-sm text-slate-500">Not linked to a client.</p>}
    </div>
  );

  return (
    <>
      <MasterDetail open={!!openId} onClose={() => setOpen(null)} list={list}
        title={opened?.title ?? (q.loading ? "Loading…" : "Reminder not in this list")}
        fullHref={opened?.client_id ? `/clients/${opened.client_id}` : undefined}
        placeholder="Pick a reminder to see its details and the client here"
        detail={detail || (!q.loading && <Empty title="Not in this list" hint="This reminder is hidden by the current filter, or was removed." />)} />
      <ReminderForm open={creating} onClose={() => setCreating(false)} onSaved={q.reload} />
    </>
  );
}
