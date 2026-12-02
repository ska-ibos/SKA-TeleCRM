"use client";
import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import { ArrowDownLeft, ArrowUpRight, BarChart3, Bell, History, Inbox, PhoneCall, PhoneIncoming, PhoneMissed, Radio, Timer, Users } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { AnimatedNumber, Badge, ErrorBox, LiveDot, Loading, StatusDot, cx, statusTone } from "@/components/common/ui";
import { AgentStatus } from "@/components/dashboard/AgentStatus";
import { CallsByHour } from "@/components/dashboard/CallsByHour";
import { NowPanel, Quiet } from "@/components/dashboard/NowPanel";
import { OngoingCallPanel } from "@/components/dashboard/OngoingCallPanel";
import { useUser } from "@/components/layout/UserContext";
import { Ext } from "@/components/common/Ext";
import { QuickCallButton } from "@/components/calls/OutboundDialog";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDuration, timeAgo } from "@/lib/utils/date";
import type { EnrichedCall } from "@/lib/services/call.service";
import type { Reminder, TeamMember } from "@/types";

const todayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const greetingFor = (h: number) => (h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
/** The three columns share one height on wide screens and scroll inside; on phones they stack. */
const PANEL = "lg:h-[max(26rem,calc(100dvh-17.5rem))]";

/** A number in the top band. */
function Kpi({ label, value, sub, icon: Icon, tone, href }: { label: string; value: number | string; sub: string; icon: ComponentType<{ className?: string }>; tone: string; href?: string }) {
  const body = (
    <>
      <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-xl", tone)}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block truncate whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-brand-200/80">{label}</span>
        <span className="block font-display text-xl font-medium leading-tight text-white">{typeof value === "number" ? <AnimatedNumber value={value} /> : value}</span>
        <span className="block truncate text-[11px] text-brand-100/70">{sub}</span>
      </span>
    </>
  );
  const cls = "flex min-w-0 items-center gap-3 rounded-2xl bg-white/[0.06] px-3 py-2.5 ring-1 ring-inset ring-white/10 transition hover:bg-white/10";
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}

/** Card with a title row and a body that scrolls inside a fixed height. */
function Panel({ title, icon, actions, children, className }: { title: string; icon: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("card flex flex-col overflow-hidden", className)}>
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <span className="text-brand-600">{icon}</span>
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        <div className="ml-auto">{actions}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">{children}</div>
    </section>
  );
}

/**
 * Dashboard (2026-12-02 redesign): everything on one screen without page scrolling on a laptop.
 * A slim top band (greeting, line status, today's four numbers), then three columns of one height
 * that scroll inside: Now (live calls / callbacks / my reminders as tabs), Recent calls, and Team
 * availability with calls by hour. The "On a call now" panel appears above them during a call.
 */
export default function DashboardPage() {
  const { user } = useUser();
  const calls = useApi<EnrichedCall[]>(`/api/calls?from=${encodeURIComponent(todayStart())}`, 10000);
  const team = useApi<(TeamMember & { departments: { name: string }[] })[]>("/api/team", 15000);
  const reminders = useApi<Reminder[]>("/api/reminders?status=pending", 20000);
  const live = useLiveCalls();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);

  if (calls.error) return <ErrorBox message={calls.error} onRetry={calls.reload} />;
  const c = calls.data ?? [];
  const answered = c.filter((x) => x.answered_at);
  const durations = answered.map((x) => x.duration_sec ?? 0).filter(Boolean);
  const missed = c.filter((x) => ["missed", "voicemail", "no_answer"].includes(x.status)).length;
  const active = (team.data ?? []).filter((m) => m.is_active);
  const liveCount = live.data?.length ?? 0;
  const overdue = now ? (reminders.data ?? []).filter((r) => r.source !== "manual" && Date.parse(r.due_at) <= now.getTime()).length : 0;

  return (
    <>
      <section className="relative mb-4 overflow-hidden rounded-3xl bg-brand-950 px-4 py-4 text-white shadow-lift sm:px-6">
        <div className="bg-dots pointer-events-none absolute inset-0" />
        <div className="hero-glow pointer-events-none absolute -right-24 -top-32 h-72 w-72 rounded-full bg-brand-500/30 blur-3xl" />
        <div className="relative grid items-center gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
          <div className="min-w-0">
            <p className="text-xs text-brand-200">{now?.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p>
            <h1 className="truncate font-display text-2xl font-medium tracking-tight">
              {now ? greetingFor(now.getHours()) : "Welcome"}, <span className="name-in inline-block text-brass-300">{user.name.trim().split(/\s+/)[0]}</span>
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
              <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ring-1 ring-inset", liveCount > 0 ? "bg-emerald-400/15 text-emerald-100 ring-emerald-300/30" : "bg-white/5 text-brand-100/85 ring-white/15")}>
                {liveCount > 0 ? <LiveDot /> : <Radio className="h-3 w-3" />}{liveCount > 0 ? `${liveCount} live now` : "Line is quiet"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-brand-100/85 ring-1 ring-inset ring-white/15">
                <span className={cx("h-1.5 w-1.5 rounded-full", user.liveTelephony ? "bg-emerald-400" : "bg-brass-300")} />{user.liveTelephony ? "Exotel live" : "Simulation"}
              </span>
              {overdue > 0 && <a href="#queue" className="nudge inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-1 text-rose-100 ring-1 ring-inset ring-rose-300/30"><Bell className="h-3 w-3" />{overdue} overdue</a>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Kpi label="Calls today" value={c.length} sub={`${c.filter((x) => x.direction === "inbound").length} in · ${c.filter((x) => x.direction === "outbound").length} out`} icon={PhoneCall} tone="bg-brand-400/20 text-brand-100" href="/calls" />
            <Kpi label="Live now" value={liveCount} sub="ringing or talking" icon={PhoneIncoming} tone="bg-sky-400/20 text-sky-100" />
            <Kpi label="Missed" value={missed} sub="today · auto callback" icon={PhoneMissed} tone="bg-rose-400/20 text-rose-100" href="/calls" />
            <Kpi label="Avg talk" value={fmtDuration(durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0)} sub={`${answered.length} answered`} icon={Timer} tone="bg-emerald-400/20 text-emerald-100" />
          </div>
        </div>
      </section>

      <OngoingCallPanel />

      <div className="grid gap-4 lg:grid-cols-12">
        <NowPanel className={cx("lg:col-span-5", PANEL)} />

        <Panel title="Recent calls" icon={<History className="h-4 w-4" />} className={cx("lg:col-span-4", PANEL)}
          actions={<Link className="link text-xs" href="/calls">View all</Link>}>
          {calls.loading && !calls.data ? <Loading rows={4} /> : !c.length
            ? <Quiet icon={<Inbox className="h-5 w-5" />} title="No calls yet today" hint="Calls show up here as soon as they come in or go out." />
            : (
              <ul>
                {c.slice(0, 30).map((x) => {
                  // missed: Call back right here (2026-12-02), beside the row (not inside the link)
                  const callBack = ["missed", "voicemail", "no_answer"].includes(x.status) && x.direction === "inbound" && !x.is_simulated;
                  return (
                  <li key={x.id} className="relative">
                    <Link href={`/calls/${x.id}`} className={cx("group flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-brand-50/60", callBack && "pr-12")}>
                      <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-full", x.direction === "inbound" ? "bg-sky-50 text-sky-700" : "bg-violet-50 text-violet-700")}>
                        {x.direction === "inbound" ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{x.client_name ?? formatPhone(x.direction === "inbound" ? x.from_number : x.to_number)}</span>
                        <span className="block truncate text-xs text-slate-500">{x.agent_name ?? "unassigned"}<Ext value={x.agent_extension} />{x.department_name ? ` · ${x.department_name}` : ""}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <Badge tone={statusTone(x.status)}>{x.status.replace("_", " ")}</Badge>
                        <span className="mt-0.5 block text-[11px] text-slate-500">{timeAgo(x.started_at)}</span>
                      </span>
                    </Link>
                    {callBack && <QuickCallButton phone={x.from_number} label="" className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-2" />}
                  </li>
                  );
                })}
              </ul>
            )}
        </Panel>

        <div className={cx("flex min-w-0 flex-col gap-4 lg:col-span-3", PANEL)}>
          <Panel title="Team" icon={<Users className="h-4 w-4" />} className="min-h-56 flex-1"
            actions={active.length > 0 && (
              <span className="flex items-center gap-2 text-xs text-slate-600">
                {(["available", "busy", "offline"] as const).map((s) => <span key={s} className="flex items-center gap-1" title={s}><StatusDot status={s} />{active.filter((m) => m.status === s).length}</span>)}
              </span>
            )}>
            {team.loading && !team.data ? <Loading rows={3} /> : <AgentStatus team={team.data ?? []} compact />}
          </Panel>
          <Panel title="Calls by hour" icon={<BarChart3 className="h-4 w-4" />} className="shrink-0">
            <div className="px-2 pb-1 pt-2">{calls.loading && !calls.data ? <Loading rows={2} /> : <CallsByHour calls={c} compact />}</div>
          </Panel>
        </div>
      </div>
    </>
  );
}
