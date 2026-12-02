"use client";
import { useState } from "react";
import { History, Search } from "lucide-react";
import { Card, cx } from "@/components/common/ui";
import { CallTable } from "@/components/calls/CallTable";
import { CsvButton, DetailHeader, RangeBar, ReportBody, useReport } from "@/components/reports/ReportKit";

const FILTERS = [["", "All"], ["inbound", "Incoming"], ["outbound", "Outgoing"], ["missed", "Missed"]] as const;

/** Reports → Calls (2026-12-02): every call in the period (up to 500), with search and quick filters. */
export default function ReportCallsPage() {
  const r = useReport("&calls=all");
  const [q, setQ] = useState(""), [f, setF] = useState<(typeof FILTERS)[number][0]>("");
  return (
    <>
      <DetailHeader r={r} title="Calls" subtitle="Every call in the period" actions={<CsvButton r={r} format="calls" label="Calls CSV" />} />
      <RangeBar r={r} />
      <ReportBody r={r}>{(d) => {
        const s = q.trim().toLowerCase();
        const rows = d.calls.filter((c) =>
          (!f || (f === "missed" ? ["missed", "voicemail", "no_answer", "busy", "failed"].includes(c.status) : c.direction === f)) &&
          (!s || [c.client_name, c.agent_name, c.department_name, c.from_number, c.to_number].some((v) => v?.toLowerCase().includes(s))));
        return (
          <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" />Calls ({rows.length}{d.calls.length >= 500 ? "+" : ""})</span>}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input className="input pl-9" placeholder="Search caller, number, agent or department…" value={q} maxLength={50} onChange={(e) => setQ(e.target.value)} aria-label="Search calls" />
              </div>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Show">
                {FILTERS.map(([v, label]) => (
                  <button key={label} type="button" aria-pressed={f === v} onClick={() => setF(v)}
                    className={cx("rounded-lg px-3 py-1.5 text-xs font-semibold transition", f === v ? "bg-white text-brand-800 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{label}</button>
                ))}
              </div>
            </div>
            {d.calls.length >= 500 && <p className="mb-3 text-xs text-slate-500">Showing the latest 500 calls. Download the CSV for all of them, or narrow the dates.</p>}
            <CallTable calls={rows} pageSize={25} resetKey={`${s}-${f}`} />
          </Card>
        );
      }}</ReportBody>
    </>
  );
}
