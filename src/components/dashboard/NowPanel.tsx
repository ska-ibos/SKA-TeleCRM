"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { BellRing, CheckCircle2, ListTodo, Phone, PhoneIncoming, Plus } from "lucide-react";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { useApi } from "@/hooks/useApi";
import { Avatar, Badge, ErrorBox, LiveDot, Loading, cx, statusTone } from "@/components/common/ui";
import { canCallbackTransfer } from "@/lib/routing/transfer-rules";
import { useUser } from "@/components/layout/UserContext";
import { CallBackButton } from "@/components/reminders/LiveReminders";
import { formatPhone } from "@/lib/utils/phone";
import { dueIn, fmtDateTime, timeAgo } from "@/lib/utils/date";
import { Ext } from "@/components/common/Ext";
import { TransferButton } from "@/components/calls/TransferDialog";
import type { Reminder } from "@/types";

type Row = Reminder & { client_name: string | null; assigned_name: string | null };
type Tab = "live" | "callbacks" | "mine";
const STAFF = ["admin", "crm_desk", "manager"];

/** A one-line "nothing here" (2026-12-01: the big empty states made the dashboard scroll). */
export function Quiet({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="fade-in flex h-full min-h-32 flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-2xl bg-brand-50 text-brand-600">{icon}</span>
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      {hint && <p className="max-w-xs text-xs text-slate-500">{hint}</p>}
      {action}
    </div>
  );
}

/**
 * The dashboard's "Now" panel (2026-12-01): live calls, callbacks waiting and my own reminders as
 * three tabs of one card instead of three stacked cards. Opens on Live when something is live,
 * else on Callbacks. Each list scrolls inside the card.
 */
export function NowPanel({ className }: { className?: string }) {
  const { user } = useUser();
  const live = useLiveCalls();
  const all = useApi<Row[]>("/api/reminders?status=pending", 10000);
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const callbacks = (all.data ?? []).filter((r) => r.source !== "manual").sort((a, b) => a.due_at.localeCompare(b.due_at));
  const mine = (all.data ?? []).filter((r) => r.source === "manual" && (!user.memberId || r.assigned_to === user.memberId || r.created_by === user.memberId))
    .sort((a, b) => a.due_at.localeCompare(b.due_at));
  const liveCount = live.data?.length ?? 0;
  const overdue = now ? callbacks.filter((r) => Date.parse(r.due_at) <= now).length : 0;
  const [picked, setPicked] = useState<Tab | null>(null);
  const tab: Tab = picked ?? (liveCount > 0 ? "live" : "callbacks");
  const mayCall = (r: Row) => STAFF.includes(user.role) || (!!user.memberId && (r.assigned_to === user.memberId || r.created_by === user.memberId));

  const tabs: { id: Tab; label: string; icon: ReactNode; count: number; alert?: boolean }[] = [
    { id: "live", label: "Live calls", icon: <PhoneIncoming className="h-4 w-4" />, count: liveCount, alert: liveCount > 0 },
    { id: "callbacks", label: "Callbacks", icon: <BellRing className="h-4 w-4" />, count: callbacks.length, alert: overdue > 0 },
    { id: "mine", label: "Reminders", icon: <ListTodo className="h-4 w-4" />, count: mine.length },
  ];

  const reminderRow = (r: Row, callable: boolean) => {
    const due = now ? dueIn(r.due_at, now) : null;
    return (
      <li key={r.id} className={cx("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition duration-200",
        due?.overdue ? "border-rose-100 bg-rose-50/50 hover:border-rose-200" : "border-slate-100 hover:border-brand-200")}>
        <Avatar name={r.client_name ?? r.title} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{r.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500">
            {due?.label && <span className={cx("font-semibold", due.overdue ? "text-rose-600" : "text-brand-700")} title={`Due ${fmtDateTime(r.due_at)}`}>{due.label}</span>}
            {r.client_name && <span className="truncate">· {r.client_name}</span>}
            {tab === "callbacks" && <span>· {r.assigned_name ?? "Unassigned"}</span>}
          </p>
        </div>
        {callable && mayCall(r) && <div className="shrink-0"><CallBackButton reminder={r} onPlaced={all.reload} /></div>}
      </li>
    );
  };

  return (
    <section id="queue" className={cx("card flex scroll-mt-24 flex-col overflow-hidden", className)}>
      <div className="flex items-center gap-1 border-b border-slate-100 p-1.5" role="tablist" aria-label="Now">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setPicked(t.id)}
            className={cx("relative flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-1.5 py-2 text-[13px] font-semibold transition",
              tab === t.id ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100")}>
            <span className="hidden xl:inline">{t.icon}</span><span className="truncate">{t.label}</span>
            <span className={cx("min-w-5 rounded-full px-1.5 text-[11px] tabular-nums",
              tab === t.id ? "bg-white/20" : t.alert ? (t.id === "live" ? "bg-emerald-500 text-white" : "bg-rose-500 text-white") : "bg-slate-200 text-slate-700")}>{t.count}</span>
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {tab === "live" && (live.error ? <ErrorBox message={live.error} /> : live.loading && !live.data ? <Loading rows={3} /> : !liveCount
          ? <Quiet icon={<Phone className="h-5 w-5" />} title="The line is quiet" hint="Calls show up here the moment they reach the menu." />
          : (
            <ul className="space-y-2">
              {live.data!.map((c) => {
                const ringing = c.status === "connecting" || c.status === "queued";
                const transferable = canCallbackTransfer(c);
                return (
                  <li key={c.id} className="relative">
                    <Link href={`/calls/${c.id}`}
                      className={cx("card-lift flex items-center gap-3 rounded-xl border p-2.5", transferable && "pb-11", ringing ? "border-sky-200 bg-sky-50/40" : c.status === "answered" ? "border-emerald-200 bg-emerald-50/30" : "border-slate-100 bg-white")}>
                      <span className={cx("relative grid h-9 w-9 shrink-0 place-items-center rounded-full", c.status === "answered" ? "bg-emerald-50 text-emerald-700" : "bg-sky-50 text-sky-700")}>
                        {ringing && <span className="ping-dot absolute inset-0 rounded-full bg-sky-200" />}
                        <PhoneIncoming className={cx("relative h-4 w-4", ringing && "animate-ring")} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{c.client_name ?? "Unknown caller"} <span className="font-mono text-xs font-normal text-slate-500">{formatPhone(c.from_number)}</span></p>
                        <p className="truncate text-xs text-slate-500">{c.route_reason ?? "In IVR menu"}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Badge tone={statusTone(c.status)}>{c.status === "connecting" ? `ringing ${c.agent_name}` : c.status === "queued" ? "on hold" : c.status === "answered" ? `with ${c.agent_name}` : c.status.replace("_", " ")}</Badge>
                        {(ringing || c.status === "answered") && <Ext value={c.agent_extension} />}
                        <p className="mt-0.5 text-[11px] text-slate-500">{timeAgo(c.started_at)}</p>
                      </div>
                    </Link>
                    {/* outside the link: opens the Transfer pop-up right here (2026-12-02) */}
                    {transferable && <TransferButton callId={c.id} className="absolute bottom-2.5 right-2.5" label="Transfer call" />}
                  </li>
                );
              })}
            </ul>
          ))}
        {tab === "callbacks" && (all.error ? <ErrorBox message={all.error} onRetry={all.reload} /> : all.loading && !all.data ? <Loading rows={3} /> : !callbacks.length
          ? <Quiet icon={<CheckCircle2 className="h-5 w-5" />} title="Every caller has been called back" hint="Missed and after-hours calls land here." />
          : <ul className="space-y-2">{callbacks.map((r) => reminderRow(r, true))}</ul>)}
        {tab === "mine" && (all.loading && !all.data ? <Loading rows={3} /> : !mine.length
          ? <Quiet icon={<CheckCircle2 className="h-5 w-5" />} title="You're all caught up" hint="Your own follow-ups show here."
              action={<Link href="/reminders" className="mt-1 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-inset ring-brand-200 transition hover:bg-brand-50"><Plus className="h-3.5 w-3.5" />Add a reminder</Link>} />
          : <ul className="space-y-2">{mine.map((r) => reminderRow(r, !!(r.phone || r.client_id)))}</ul>)}
      </div>
      <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs">
        <span className="flex items-center gap-1.5 text-slate-500"><LiveDot />Updates by itself</span>
        <Link href={tab === "live" ? "/calls" : "/reminders"} className="link">{tab === "live" ? "Call history" : "All reminders"} →</Link>
      </div>
    </section>
  );
}
