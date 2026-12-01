"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Bell, CheckCircle2, History, PhoneCall, PhoneIncoming, PhoneMissed, Plus, Radio, Timer, Users } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { Card, ErrorBox, LiveDot, Loading, StatusDot, cx } from "@/components/common/ui";
import { StatCard } from "@/components/dashboard/StatCard";
import { RecentCalls } from "@/components/dashboard/RecentCalls";
import { AgentStatus } from "@/components/dashboard/AgentStatus";
import { CallsByHour } from "@/components/dashboard/CallsByHour";
import { IncomingQueuePanel } from "@/components/dashboard/IncomingQueuePanel";
import { OngoingCallPanel } from "@/components/dashboard/OngoingCallPanel";
import { useUser } from "@/components/layout/UserContext";
import { dueIn, fmtDuration } from "@/lib/utils/date";
import type { EnrichedCall } from "@/lib/services/call.service";
import type { Reminder, TeamMember } from "@/types";

const todayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const greetingFor = (h: number) => (h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
const heroBtn = "inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition duration-200 ease-soft hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]";
const ghostBtn = `${heroBtn} bg-white/10 ring-1 ring-inset ring-white/20 hover:bg-white/15`;
const chip = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ring-1 ring-inset transition-colors duration-300";

/**
 * Dashboard (2026-11-28 refresh): no Simulator button (test calls live in Settings → Call
 * simulator, admins only); the hero shows line status and overdue callbacks; callbacks are
 * listed once (Callbacks pending), and "My reminders" keeps only personal reminders.
 * 2026-12-01: compact, less scrolling - a slimmer header, smaller numbers, and two columns: live
 * calls, callbacks and recent calls on the left; team, reminders and calls by hour on the right.
 * Long lists scroll inside their card. No "New client" (clients are created in SKA OS).
 */
export default function DashboardPage() {
  const { user } = useUser();
  const calls = useApi<EnrichedCall[]>(`/api/calls?from=${encodeURIComponent(todayStart())}`, 10000);
  const team = useApi<(TeamMember & { departments: { name: string }[] })[]>("/api/team", 15000);
  const reminders = useApi<(Reminder & { client_name: string | null })[]>(`/api/reminders?status=pending${user.memberId ? "&mine=1" : ""}`, 20000);
  const live = useLiveCalls();
  // Set after mount, because the server's clock and timezone differ from the browser's.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);

  if (calls.error) return <ErrorBox message={calls.error} onRetry={calls.reload} />;
  const c = calls.data ?? [];
  const answered = c.filter((x) => x.answered_at);
  const durations = answered.map((x) => x.duration_sec ?? 0).filter(Boolean);
  const active = (team.data ?? []).filter((m) => m.is_active);
  const liveCount = live.data?.length ?? 0;
  const mine = (reminders.data ?? []).filter((r) => r.source === "manual");
  const overdueCallbacks = now ? (reminders.data ?? []).filter((r) => r.source !== "manual" && new Date(r.due_at).getTime() <= now.getTime()).length : 0;

  return (
    <>
      <section className="relative mb-4 overflow-hidden rounded-3xl bg-brand-950 px-5 py-4 text-white shadow-lift sm:px-7">
        <div className="bg-dots pointer-events-none absolute inset-0" />
        <div className="hero-glow pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-brand-500/30 blur-3xl" />
        <div className="hero-glow pointer-events-none absolute -bottom-32 left-1/3 h-56 w-56 rounded-full bg-brass-500/10 blur-3xl [animation-delay:-6s]" />
        <div className="relative flex flex-wrap items-center justify-between gap-5">
          <div className="stagger min-w-0">
            <p className="h-5 text-sm text-brand-200">{now?.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p>
            <h1 className="mt-0.5 font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {now ? greetingFor(now.getHours()) : "Welcome"}, <span className="name-in inline-block text-brass-300">{user.name.trim().split(/\s+/)[0]}</span>
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium">
              <span className={cx(chip, liveCount > 0 ? "bg-emerald-400/15 text-emerald-100 ring-emerald-300/30" : "bg-white/5 text-brand-100/85 ring-white/15")}>
                {liveCount > 0 ? <LiveDot /> : <Radio className="h-3.5 w-3.5" />}
                {liveCount > 0 ? `${liveCount} ${liveCount === 1 ? "call" : "calls"} live now` : "Line is quiet"}
              </span>
              <span className={cx(chip, "bg-white/5 text-brand-100/85 ring-white/15")} title={user.liveTelephony ? "Calls come in on the real Exotel number" : "Calls are simulated: no real phones ring"}>
                <span className={cx("h-1.5 w-1.5 rounded-full", user.liveTelephony ? "bg-emerald-400" : "bg-brass-300")} />
                {user.liveTelephony ? "Operations line · Exotel live" : "Simulation mode"}
              </span>
              {overdueCallbacks > 0 && (
                <a href="#queue" className={cx(chip, "nudge bg-rose-500/20 text-rose-100 ring-rose-300/30 hover:bg-rose-500/30")}>
                  <Bell className="h-3.5 w-3.5" />{overdueCallbacks} {overdueCallbacks === 1 ? "callback" : "callbacks"} overdue
                </a>
              )}
            </div>
          </div>
          <div className="slide-in-right flex flex-wrap gap-2 [animation-delay:0.15s]">
            <a href="#queue" className={`${heroBtn} bg-brass-300 text-brand-950 shadow-lg shadow-brass-500/20 hover:bg-brass-200`}><PhoneIncoming className="h-4 w-4" />Live calls & callbacks</a>
            <Link href="/calls" className={ghostBtn}><History className="h-4 w-4" />Call history</Link>
            <Link href="/clients" className={ghostBtn}><Users className="h-4 w-4" />Clients</Link>
          </div>
        </div>
      </section>

      <OngoingCallPanel />

      <div className="stagger grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard compact label="Calls today" value={c.length} hint={`${c.filter((x) => x.direction === "inbound").length} in · ${c.filter((x) => x.direction === "outbound").length} out`} icon={PhoneCall} href="/calls" />
        <StatCard compact label="Live now" value={liveCount} hint="Ringing or connected" icon={PhoneIncoming} accent="sky" live={liveCount > 0} />
        <StatCard compact label="Missed / voicemail" value={c.filter((x) => ["missed", "voicemail", "no_answer"].includes(x.status)).length} hint="Today · auto callback" icon={PhoneMissed} accent="rose" href="/calls" />
        <StatCard compact label="Avg talk time" value={fmtDuration(durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0)} hint={`${answered.length} answered today`} icon={Timer} accent="green" />
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <IncomingQueuePanel />
          <Card title="Recent calls" actions={<Link className="link text-xs" href="/calls">View all</Link>}>
            {calls.loading ? <Loading /> : <RecentCalls calls={c} />}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
        <Card title="Team availability" actions={active.length > 0 && (
          <span className="flex items-center gap-2.5 text-xs text-slate-600">
            {(["available", "busy", "offline"] as const).map((s) => (
              <span key={s} className="flex items-center gap-1" title={s}><StatusDot status={s} />{active.filter((m) => m.status === s).length}</span>
            ))}
          </span>
        )}>
          {team.loading ? <Loading rows={3} /> : <AgentStatus team={team.data ?? []} compact />}
        </Card>
        <Card title={<span className="flex items-center gap-2"><Bell className="h-4 w-4" />{user.memberId ? "My reminders" : "Reminders"}</span>}
          actions={<Link className="link text-xs" href="/reminders">Open</Link>}>
          {reminders.loading ? <Loading rows={3} /> : !mine.length ? (
            <div className="fade-in flex flex-col items-center gap-2 py-4 text-center">
              <span className="animate-float grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span>
              <p className="text-sm font-semibold text-slate-700">You&apos;re all caught up</p>
              <p className="max-w-[16rem] text-xs text-slate-500">Callbacks for missed calls are under <a href="#queue" className="link">Callbacks pending</a>. Your own follow-ups show here.</p>
              <Link href="/reminders" className="mt-1 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-inset ring-brand-200 transition hover:bg-brand-50"><Plus className="h-3.5 w-3.5" />Add a reminder</Link>
            </div>
          ) : (
            <ul className="stagger space-y-2">
              {mine.slice(0, 6).map((r) => {
                const due = now ? dueIn(r.due_at, now.getTime()) : null;
                return (
                  <li key={r.id} className={cx("rounded-xl border p-3 text-sm transition duration-200", due?.overdue ? "border-rose-100 bg-rose-50/40 hover:border-rose-200" : "border-slate-100 hover:border-brand-200")}>
                    <p className="font-semibold">{r.title}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      {due?.label && <span className={cx("font-semibold", due.overdue ? "text-rose-600" : "text-brand-700")}>{due.label}</span>}
                      {r.client_name && <span>· {r.client_name}</span>}
                    </p>
                  </li>
                );
              })}
              {mine.length > 6 && <li><Link href="/reminders" className="link text-xs">+{mine.length - 6} more</Link></li>}
            </ul>
          )}
        </Card>
        <Card title="Calls by hour">
          {calls.loading ? <Loading rows={2} /> : <CallsByHour calls={c} />}
        </Card>
        </div>
      </div>
    </>
  );
}
