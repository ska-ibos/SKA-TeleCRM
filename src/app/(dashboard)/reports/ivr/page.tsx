"use client";
import { Grid3x3 } from "lucide-react";
import { Card } from "@/components/common/ui";
import { Breakdown, CsvButton, DetailHeader, Legend, RangeBar, ReportBody, useReport } from "@/components/reports/ReportKit";

/** Reports → IVR keys (2026-12-02): its own page, same date range as the overview (?from&to). */
export default function ReportIVRkeysPage() {
  const r = useReport();
  return (
    <>
      <DetailHeader r={r} title="IVR keys" subtitle="What incoming callers pressed in the menu" actions={<CsvButton r={r} format="ivr" label="IVR keys CSV" />} />
      <RangeBar r={r} />
      <ReportBody r={r}>{(d) => {
        const rows = d.byIvrInput;
        const best = [...rows].filter((x) => x.total >= 3).sort((a, b) => b.answered / b.total - a.answered / a.total)[0];
        return (
          <>
            <div className="stagger mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card><p className="text-xs font-medium text-slate-500">Keys with calls</p><p className="mt-1 font-display text-2xl">{rows.length}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Busiest</p><p className="mt-1 truncate font-display text-2xl">{rows[0]?.name ?? "—"}</p><p className="text-xs text-slate-500">{rows[0] ? `${rows[0].total} calls` : ""}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Best answer rate</p><p className="mt-1 truncate font-display text-2xl">{best?.name ?? "—"}</p><p className="text-xs text-slate-500">{best ? `${Math.round((best.answered / best.total) * 100)}% of ${best.total}` : "needs 3+ calls"}</p></Card>
              <Card><p className="text-xs font-medium text-slate-500">Most missed</p><p className="mt-1 truncate font-display text-2xl">{[...rows].sort((a, b) => b.missed - a.missed)[0]?.missed ? [...rows].sort((a, b) => b.missed - a.missed)[0].name : "—"}</p><p className="text-xs text-slate-500">{[...rows].sort((a, b) => b.missed - a.missed)[0]?.missed ?? 0} missed</p></Card>
            </div>
            <Card title={<span className="flex items-center gap-2"><Grid3x3 className="h-4 w-4" />IVR keys</span>} actions={<Legend />}>
              <Breakdown rows={rows} nameLabel="Key" />
              <p className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">A key is what the caller pressed: 1 = CRM desk, 2 = missed call, 3–9 = departments, 2–6 digits = an extension, &quot;none&quot; = no key pressed.</p>
            </Card>
          </>
        );
      }}</ReportBody>
    </>
  );
}
