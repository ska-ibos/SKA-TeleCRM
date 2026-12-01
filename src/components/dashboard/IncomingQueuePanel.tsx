"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BellRing, CheckCircle2, Phone, PhoneIncoming } from "lucide-react";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { useApi } from "@/hooks/useApi";
import { Avatar, Badge, Card, Empty, ErrorBox, LiveDot, Loading, Pagination, cx, enter, statusTone } from "@/components/common/ui";
import { canCallbackTransfer } from "@/lib/routing/transfer-rules";
import { usePagination } from "@/hooks/usePagination";
import { useUser } from "@/components/layout/UserContext";
import { CallBackButton } from "@/components/reminders/LiveReminders";
import { formatPhone } from "@/lib/utils/phone";
import { dueIn, fmtDateTime, timeAgo } from "@/lib/utils/date";
import type { Reminder } from "@/types";
import { Ext } from "@/components/common/Ext";

type CallbackRow = Reminder & { client_name: string | null; assigned_name: string | null };
const STAFF = ["admin", "crm_desk", "manager"];

/** Shown while nothing is live: a phone with slow radar rings, so the card reads as "listening". */
function QuietLine() {
  return (
    <div className="fade-in flex flex-col items-center gap-3 py-8 text-center">
      <span className="relative grid h-16 w-16 place-items-center">
        <span className="radar-ring absolute inset-0 rounded-full bg-brand-200" />
        <span className="radar-ring-2 absolute inset-0 rounded-full bg-brand-200" />
        <span className="radar-ring-3 absolute inset-0 rounded-full bg-brand-200" />
        <span className="relative grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-600 ring-1 ring-brand-100"><Phone className="h-6 w-6" /></span>
      </span>
      <div>
        <p className="font-semibold text-slate-700">The line is quiet</p>
        <p className="mt-0.5 text-sm text-slate-500">Calls show up here the moment they reach the menu.</p>
      </div>
    </div>
  );
}

/** Live calls + callbacks waiting (was the Incoming Queue page; now on the Dashboard). */
export function IncomingQueuePanel() {
  const { user } = useUser();
  const live = useLiveCalls();
  const callbacks = useApi<CallbackRow[]>("/api/reminders?status=pending", 10000);
  // overdue first, then by due time
  const pendingCallbacks = (callbacks.data ?? []).filter((r) => r.source !== "manual").sort((a, b) => a.due_at.localeCompare(b.due_at));
  const pg = usePagination(pendingCallbacks, { pageSize: 6 });
  // ticks so "overdue 5m" stays true without a reload; set after mount (server clock differs)
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const overdue = now ? pendingCallbacks.filter((r) => new Date(r.due_at).getTime() <= now).length : 0;
  const mayCall = (r: CallbackRow) => STAFF.includes(user.role) || (!!user.memberId && (r.assigned_to === user.memberId || r.created_by === user.memberId));

  return (
    <div id="queue" className="grid scroll-mt-24 items-start gap-4 xl:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><PhoneIncoming className="h-4 w-4" />Live calls ({live.data?.length ?? 0})</span>} actions={<Badge tone="green"><LiveDot className="mr-1" />Live</Badge>}>
        {live.error ? <ErrorBox message={live.error} /> : live.loading ? <Loading rows={3} /> : !live.data?.length ? <QuietLine /> : (
          <ul className="stagger -mr-2 max-h-[26rem] space-y-3 overflow-y-auto overscroll-contain pr-2">
            {live.data.map((c) => {
              const ringing = c.status === "connecting" || c.status === "queued";
              // Exotel calls stay "connecting" until they end, so a call put through to an agent can be transferred
              const transferable = canCallbackTransfer(c);
              return (
                <li key={c.id}>
                  <Link href={transferable ? `/calls/${c.id}#transfer` : `/calls/${c.id}`} title={transferable ? "Open the call to add notes or transfer it" : undefined}
                    className={cx("card-lift flex items-center gap-3 rounded-xl border bg-white p-3", ringing ? "border-sky-200 bg-sky-50/40" : c.status === "answered" ? "border-emerald-200 bg-emerald-50/30" : "border-slate-100")}>
                    <span className={cx("relative grid h-10 w-10 shrink-0 place-items-center rounded-full", c.status === "answered" ? "bg-emerald-50 text-emerald-700" : "bg-sky-50 text-sky-700")}>
                      {ringing && <span className="ping-dot absolute inset-0 rounded-full bg-sky-200" />}
                      <PhoneIncoming className={cx("relative h-5 w-5", ringing && "animate-ring")} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{c.client_name ?? "Unknown caller"} <span className="font-mono text-xs font-normal text-slate-500">{formatPhone(c.from_number)}</span></p>
                      <p className="truncate text-xs text-slate-500">{c.route_reason ?? "In IVR menu"}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <Badge tone={statusTone(c.status)}>{c.status === "connecting" ? `ringing ${c.agent_name}` : c.status === "queued" ? `on hold · ringing ${c.agent_name}` : c.status === "answered" ? `with ${c.agent_name}` : c.status.replace("_", " ")}</Badge>
                      {(ringing || c.status === "answered") && <Ext value={c.agent_extension} />}
                      <p className="mt-1 text-[11px] text-slate-500">{timeAgo(c.started_at)}{transferable && <span className="ml-1 font-semibold text-brand-700">· Transfer →</span>}</p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card
        title={<span className="flex items-center gap-2"><BellRing className="h-4 w-4" />Callbacks pending ({pendingCallbacks.length}){overdue > 0 && <Badge tone="red">{overdue} overdue</Badge>}</span>}
        actions={<Link className="link text-xs" href="/reminders">All reminders</Link>}>
        {callbacks.error ? <ErrorBox message={callbacks.error} onRetry={callbacks.reload} /> : callbacks.loading ? <Loading rows={3} /> : !pendingCallbacks.length ? (
          <div className="fade-in flex flex-col items-center gap-2 py-8 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span>
            <p className="font-semibold text-slate-700">Every caller has been called back</p>
            <p className="text-sm text-slate-500">Missed and after-hours calls land here.</p>
          </div>
        ) : (
          <>
            <ul key={`${pg.page}-${pg.pageSize}`} className="space-y-2">
              {pg.rows.map((r, i) => {
                const due = now ? dueIn(r.due_at, now) : null;
                return (
                  <li key={r.id} {...enter(i)} className={cx("row-enter group flex items-center gap-3 rounded-xl border p-3 text-sm transition duration-200",
                    due?.overdue ? "border-rose-100 bg-rose-50/40 hover:border-rose-200" : "border-slate-100 hover:border-brand-200")}>
                    <Avatar name={r.client_name ?? r.title} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{r.title}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        {due?.label && <span className={cx("font-semibold", due.overdue ? "text-rose-600" : "text-brand-700")} title={`Due ${fmtDateTime(r.due_at)}`}>{due.label}</span>}
                        <span>· {r.assigned_name ?? "Unassigned"}</span>
                        <Badge tone="amber">{r.source.replace("_", " ")}</Badge>
                        {r.client_id && <Link className="link" href={`/clients/${r.client_id}`}>Open {r.client_name}</Link>}
                      </p>
                    </div>
                    {mayCall(r) && <div className="shrink-0"><CallBackButton reminder={r} onPlaced={callbacks.reload} /></div>}
                  </li>
                );
              })}
            </ul>
            <Pagination p={pg} noun="callbacks" />
          </>
        )}
      </Card>
    </div>
  );
}
