"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, CalendarRange, Download } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { Button, Card, ErrorBox, Field, Loading, PageHeader, cx } from "@/components/common/ui";
import { useUser } from "@/components/layout/UserContext";
import { MAX_RANGE_DAYS, REPORT_MIN_DATE, dateRangeErrors, fmtYmd, localYmd, rangeDays, rangeToIso, shiftYmd } from "@/lib/utils/date-range";
import type { buildReport } from "@/lib/services/report.service";

export type Report = Awaited<ReturnType<typeof buildReport>> & { truncated?: boolean };
export type BreakdownRow = Report["byAgent"][number];

const PRESETS: { label: string; range: (today: string) => [string, string] }[] = [
  { label: "Today", range: (t) => [t, t] },
  { label: "7 days", range: (t) => [shiftYmd(-6, t), t] },
  { label: "30 days", range: (t) => [shiftYmd(-29, t), t] },
  { label: "This month", range: (t) => [`${t.slice(0, 8)}01`, t] },
  { label: "90 days", range: (t) => [shiftYmd(-89, t), t] },
];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The report's date range, kept in the address (?from=YYYY-MM-DD&to=YYYY-MM-DD) so the overview
 * and each detail page show the same period, and a link can be shared (2026-12-02).
 */
export function useReport(extra = "") {
  const { can } = useUser();
  const router = useRouter();
  const path = usePathname();
  const today = localYmd();
  const [from, setFrom] = useState(() => shiftYmd(-29)), [to, setTo] = useState(today);
  const [ready, setReady] = useState(false);
  // read the range from the address after mount (no search params during the server render)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const f = p.get("from"), t = p.get("to");
    if (f && YMD.test(f)) setFrom(f);
    if (t && YMD.test(t)) setTo(t);
    setReady(true);
  }, []);
  const errs = dateRangeErrors(from, to, today);
  const valid = !errs.from && !errs.to;
  useEffect(() => {
    if (!ready || !valid) return;
    const want = `?from=${from}&to=${to}`;
    if (window.location.search !== want) router.replace(`${path}${want}`, { scroll: false });
  }, [ready, valid, from, to, path, router]);
  const qs = valid ? new URLSearchParams(rangeToIso(from, to)).toString() : "";
  const q = useApi<Report>(can("reports:read") && valid && ready ? `/api/reports?${qs}${extra}` : null);
  return { from, to, setFrom, setTo, today, errs, valid, qs, q, allowed: can("reports:read"), range: `?from=${from}&to=${to}` };
}

/** Date pickers + quick ranges, on one line. */
export function RangeBar({ r }: { r: ReturnType<typeof useReport> }) {
  const fromMax = r.to && r.to >= REPORT_MIN_DATE && r.to <= r.today ? r.to : r.today;
  const toMin = r.from && r.from >= REPORT_MIN_DATE && r.from <= r.today ? r.from : REPORT_MIN_DATE;
  return (
    <Card className="mb-5">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <span className="hidden h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600 sm:grid"><CalendarRange className="h-5 w-5" /></span>
        <Field label="From" required error={r.errs.from}>
          <input type="date" required aria-invalid={!!r.errs.from} className={cx("input", r.errs.from && "input-error")} value={r.from} min={REPORT_MIN_DATE} max={fromMax} onChange={(e) => r.setFrom(e.target.value)} />
        </Field>
        <Field label="To" required error={r.errs.to}>
          <input type="date" required aria-invalid={!!r.errs.to} className={cx("input", r.errs.to && "input-error")} value={r.to} min={toMin} max={r.today} onChange={(e) => r.setTo(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Quick ranges">
          {PRESETS.map((p) => {
            const [f, t] = p.range(r.today);
            const on = f === r.from && t === r.to;
            return (
              <button key={p.label} type="button" aria-pressed={on} onClick={() => { r.setFrom(f); r.setTo(t); }}
                className={cx("rounded-lg px-3 py-1.5 text-xs font-semibold transition", on ? "bg-white text-brand-800 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{p.label}</button>
            );
          })}
        </div>
        {r.valid && <span className="pb-2 text-xs text-slate-500">{rangeDays(r.from, r.to)} {rangeDays(r.from, r.to) === 1 ? "day" : "days"} · max {MAX_RANGE_DAYS}</span>}
      </div>
    </Card>
  );
}

/** Loading / error / invalid range / truncated notice around a report body. */
export function ReportBody({ r, children }: { r: ReturnType<typeof useReport>; children: (data: Report) => ReactNode }) {
  if (!r.allowed) return <ErrorBox message="Reports are available to admins, managers and the CRM desk." />;
  if (!r.valid) return <Card><p className="py-6 text-center text-sm text-slate-500">Choose a valid date range above to see the report.</p></Card>;
  if (r.q.error) return <ErrorBox message={r.q.error} onRetry={r.q.reload} />;
  if (!r.q.data) return <Card><Loading rows={5} /></Card>;
  return (
    <>
      {r.q.data.truncated && <p className="fade-in mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">This range has more than 2,000 calls, so the figures cover the latest 2,000 only ({fmtYmd(r.from)} – {fmtYmd(r.to)}). Narrow the dates for exact totals.</p>}
      {children(r.q.data)}
    </>
  );
}

/** CSV download for the current range. */
export function CsvButton({ r, format, label }: { r: ReturnType<typeof useReport>; format: string; label: string }) {
  return r.valid
    ? <a href={`/api/reports?${r.qs}&format=${format}`}><Button variant="secondary"><Download className="h-4 w-4" />{label}</Button></a>
    : <Button variant="secondary" disabled title="Fix the date range first"><Download className="h-4 w-4" />{label}</Button>;
}

/** Header of a report detail page: back to the overview (same range) + title + actions. */
export function DetailHeader({ r, title, subtitle, actions }: { r: ReturnType<typeof useReport>; title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <PageHeader title={title} subtitle={subtitle} actions={actions}
      leading={<Link href={`/reports${r.range}`} aria-label="Back to reports" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-200"><ArrowLeft className="h-4 w-4" /></Link>} />
  );
}

export function Legend() {
  return (
    <span className="flex items-center gap-3 text-xs font-medium text-slate-600">
      <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-good" />Answered</span>
      <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-bad" />Missed</span>
      <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />Other</span>
    </span>
  );
}

/** One row per agent / department / key: stacked bar of answered, missed, other, plus numbers. */
export function Breakdown({ rows, limit, nameLabel = "Name" }: { rows: BreakdownRow[]; limit?: number; nameLabel?: string }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  const max = Math.max(1, ...rows.map((x) => x.total));
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">No calls in this period</p>;
  return (
    <div className="table-bleed">
      <table className="table table-compact">
        <thead><tr><th>{nameLabel}</th><th className="w-full min-w-24">Volume</th><th className="text-right">Total</th><th className="text-right">Answered</th><th className="text-right">Missed</th><th className="text-right">Rate</th></tr></thead>
        <tbody>{shown.map((x, i) => {
          const other = Math.max(0, x.total - x.answered - x.missed);
          return (
            <tr key={x.name}>
              <td className="whitespace-nowrap font-semibold">{x.name}</td>
              <td>
                <div className="bar-x flex h-2.5 gap-0.5" style={{ width: `${(x.total / max) * 100}%`, animationDelay: `${i * 50}ms` }} title={`${x.answered} answered, ${x.missed} missed, ${other} other`}>
                  {x.answered > 0 && <span className="rounded-[3px] bg-chart-good" style={{ flexGrow: x.answered }} />}
                  {x.missed > 0 && <span className="rounded-[3px] bg-chart-bad" style={{ flexGrow: x.missed }} />}
                  {other > 0 && <span className="rounded-[3px] bg-slate-300" style={{ flexGrow: other }} />}
                </div>
              </td>
              <td className="text-right font-semibold tabular-nums">{x.total}</td>
              <td className="text-right tabular-nums text-slate-600">{x.answered}</td>
              <td className="text-right tabular-nums text-slate-600">{x.missed}</td>
              <td className="text-right tabular-nums text-slate-600">{x.total ? Math.round((x.answered / x.total) * 100) : 0}%</td>
            </tr>
          );
        })}
        </tbody>
      </table>
      {limit && rows.length > limit && <p className="mt-2 text-xs text-slate-500">+{rows.length - limit} more</p>}
    </div>
  );
}
