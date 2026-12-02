"use client";
import { Building2 } from "lucide-react";
import { Card } from "@/components/common/ui";
import { Breakdown, CsvButton, DetailHeader, Legend, RangeBar, ReportBody, useReport } from "@/components/reports/ReportKit";

/** Reports → Departments (2026-12-02): its own page, same date range as the overview (?from&to). */
export default function ReportDepartmentsPage() {
  const r = useReport();
  return (
    <>
      <DetailHeader r={r} title="Departments" subtitle="Which teams the calls were for" actions={<CsvButton r={r} format="departments" label="Departments CSV" />} />
      <RangeBar r={r} />
      <ReportBody r={r}>{(d) => {
        const rows = d.byDepartment;
        const best = [...rows].filter((x) => x.total >= 3).sort((a, b) => b.answered / b.total - a.answered / a.total)[0];
        return (
          <>
            <div className="stagger mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card><p className="text-xs font-medium text-slate-500">Departments with calls</p><p className="mt-1 font-display text-2xl">{rows.length}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Busiest</p><p className="mt-1 truncate font-display text-2xl">{rows[0]?.name ?? "—"}</p><p className="text-xs text-slate-500">{rows[0] ? `${rows[0].total} calls` : ""}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Best answer rate</p><p className="mt-1 truncate font-display text-2xl">{best?.name ?? "—"}</p><p className="text-xs text-slate-500">{best ? `${Math.round((best.answered / best.total) * 100)}% of ${best.total}` : "needs 3+ calls"}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Most missed</p><p className="mt-1 truncate font-display text-2xl">{[...rows].sort((a, b) => b.missed - a.missed)[0]?.missed ? [...rows].sort((a, b) => b.missed - a.missed)[0].name : "—"}</p><p className="text-xs text-slate-500">{[...rows].sort((a, b) => b.missed - a.missed)[0]?.missed ?? 0} missed</p></Card>
            </div>
            <Card title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4" />Departments</span>} actions={<Legend />}>
              <Breakdown rows={rows} nameLabel="Department" />
              
            </Card>
          </>
        );
      }}</ReportBody>
    </>
  );
}
