"use client";
import Link from "next/link";
import type { ComponentType } from "react";
import { ArrowRight, Building2, Grid3x3, History, PhoneCall, PhoneMissed, Repeat, Timer, Users } from "lucide-react";
import { PageHeader, cx } from "@/components/common/ui";
import { StatCard } from "@/components/dashboard/StatCard";
import { CsvButton, RangeBar, ReportBody, useReport, type BreakdownRow } from "@/components/reports/ReportKit";
import { fmtDuration } from "@/lib/utils/date";

/** A section of the report: a short preview; the whole card opens its own page (2026-12-02). */
function SectionCard({ href, title, hint, icon: Icon, tone, rows, empty }: {
  href: string; title: string; hint: string; icon: ComponentType<{ className?: string }>; tone: string; rows: { name: string; value: string; sub?: string }[]; empty: string;
}) {
  return (
    <Link href={href} className="card card-lift group flex flex-col p-5 focus-visible:ring-4 focus-visible:ring-brand-100">
      <div className="flex items-start gap-3">
        <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-2xl transition-transform duration-300 group-hover:scale-110", tone)}><Icon className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-medium leading-tight text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{hint}</p>
        </div>
        <ArrowRight className="h-5 w-5 shrink-0 text-slate-300 transition duration-300 group-hover:translate-x-1 group-hover:text-brand-600" />
      </div>
      <ul className="mt-4 flex-1 space-y-2">
        {rows.length ? rows.map((r) => (
          <li key={r.name} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate text-slate-700">{r.name}</span>
            {r.sub && <span className="text-xs text-slate-400">{r.sub}</span>}
            <span className="font-semibold tabular-nums text-slate-900">{r.value}</span>
          </li>
        )) : <li className="text-sm text-slate-400">{empty}</li>}
      </ul>
      <span className="mt-4 text-xs font-semibold text-brand-700 group-hover:underline">Open full report →</span>
    </Link>
  );
}
const top = (rows: BreakdownRow[]) => rows.slice(0, 4).map((r) => ({ name: r.name, value: String(r.total), sub: `${r.total ? Math.round((r.answered / r.total) * 100) : 0}% answered` }));

/**
 * Reports overview (2026-12-02): date range, the headline numbers, and one card per section
 * (Agents, Departments, IVR keys, Calls). Each card opens its own page with the full details,
 * keeping the same date range (?from&to).
 */
export default function ReportsPage() {
  const r = useReport();
  return (
    <>
      <PageHeader title="Reports" subtitle="Operations call performance. Open a section for its full details." actions={<CsvButton r={r} format="calls" label="Calls CSV" />} />
      <RangeBar r={r} />
      <ReportBody r={r}>{(d) => {
        const t = d.totals;
        return (
          <>
            <div className="stagger grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatCard compact label="Total calls" value={t.total} hint={`${t.inbound} in · ${t.outbound} out`} icon={PhoneCall} />
              <StatCard compact label="Answer rate" value={t.answerRate} suffix="%" hint={`${t.answered} answered`} icon={Repeat} accent="green" />
              <StatCard compact label="Missed / voicemail" value={t.missed} hint={`${t.voicemails} voicemails · ${t.afterHours} after hours`} icon={PhoneMissed} accent="rose" />
              <StatCard compact label="Avg talk time" value={fmtDuration(t.avgDurationSec)} hint={`sticky-hit rate ${t.stickyHitRate}%`} icon={Timer} accent="amber" />
            </div>
            <div className="stagger mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <SectionCard href={`/reports/agents${r.range}`} title="Agents" hint="Calls, answered and missed per person" icon={Users} tone="bg-brand-50 text-brand-700" rows={top(d.byAgent)} empty="No calls in this period" />
              <SectionCard href={`/reports/departments${r.range}`} title="Departments" hint="Which teams the calls were for" icon={Building2} tone="bg-sky-50 text-sky-700" rows={top(d.byDepartment)} empty="No calls in this period" />
              <SectionCard href={`/reports/ivr${r.range}`} title="IVR keys" hint="What callers pressed in the menu" icon={Grid3x3} tone="bg-violet-50 text-violet-700" rows={top(d.byIvrInput)} empty="No menu presses in this period" />
              <SectionCard href={`/reports/calls${r.range}`} title="Calls" hint="Every call in the period, searchable" icon={History} tone="bg-brass-100 text-brass-600"
                rows={[
                  { name: "Inbound", value: String(t.inbound) }, { name: "Outbound", value: String(t.outbound) },
                  { name: "After hours", value: String(t.afterHours) }, { name: "Sticky routed", value: String(t.stickyRouted) },
                ]} empty="No calls" />
            </div>
          </>
        );
      }}</ReportBody>
    </>
  );
}
