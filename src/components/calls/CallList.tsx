"use client";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { Badge, Empty, ErrorBox, Loading, Pagination, cx, statusTone } from "../common/ui";
import { ListRow, MasterList } from "../common/MasterDetail";
import { usePagination } from "@/hooks/usePagination";
import { useApi } from "@/hooks/useApi";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime, fmtDuration } from "@/lib/utils/date";
import { CallDetails } from "./CallDetails";
import type { EnrichedCall, getCallDetail } from "@/lib/services/call.service";

const DirIcon = ({ inbound, className }: { inbound: boolean; className?: string }) => (
  <span className={cx("grid shrink-0 place-items-center rounded-full", inbound ? "bg-sky-50 text-sky-700" : "bg-violet-50 text-violet-700", className)} title={inbound ? "inbound" : "outbound"}>
    {inbound ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
  </span>
);

/** Compact call list for the split view. Live polling keeps the page and the selection. */
export function CallList({ calls, resetKey, openId, onOpen }: { calls: EnrichedCall[]; resetKey?: string; openId: string | null; onOpen: (id: string) => void }) {
  const pg = usePagination(calls, { resetKey });
  if (!calls.length) return <Empty title="No calls match" hint="Try other filters, or clear the search." />;
  return (
    <>
      <MasterList key={`${pg.page}-${pg.pageSize}`}>
        {pg.rows.map((c, i) => {
          const inbound = c.direction === "inbound";
          const agent = c.agent_name ?? c.initiated_by_name;
          return (
            <ListRow key={c.id} selected={openId === c.id} onSelect={() => onOpen(c.id)} style={{ "--i": i } as React.CSSProperties}>
              <DirIcon inbound={inbound} className="h-8 w-8 transition-transform duration-200 ease-soft group-hover:scale-110" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-semibold text-slate-900">{c.client_name ?? "Unknown"}</span>
                  <Badge tone={statusTone(c.status)} className="ml-auto">{c.status.replace("_", " ")}</Badge>
                </span>
                <span className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                  <span className="truncate font-mono">{formatPhone(inbound ? c.from_number : c.to_number)}</span>
                  <span className="ml-auto shrink-0 tabular-nums">{fmtDuration(c.duration_sec)}</span>
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="truncate">{fmtDateTime(c.started_at)}{c.department_name && ` · ${c.department_name}`}{agent && ` · ${c.transferred_from_name ? `${c.transferred_from_name} → ` : ""}${agent}`}</span>
                  {c.after_hours && <Badge tone="indigo" className="ml-auto">after hours</Badge>}
                  {c.is_simulated && <span title="Test call made in simulation mode: no real phone rang"><Badge tone="amber">test</Badge></span>}
                </span>
              </span>
            </ListRow>
          );
        })}
      </MasterList>
      <Pagination p={pg} noun="calls" />
    </>
  );
}

/** Call shown in the preview pane (same content as the call's own page; refreshes while live). */
export function CallPreview({ id }: { id: string }) {
  const q = useApi<Awaited<ReturnType<typeof getCallDetail>>>(`/api/calls?id=${id}`, 5000);
  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading rows={5} />;
  const inbound = q.data.call.direction === "inbound";
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <DirIcon inbound={inbound} className="h-12 w-12 [&_svg]:h-5 [&_svg]:w-5" />
        <div className="min-w-0">
          <h2 className="truncate font-display text-2xl font-medium leading-tight">{inbound ? "Inbound" : "Outbound"} call</h2>
          <p className="text-sm text-slate-500">{q.data.call.client_name ?? "Unknown caller"} · {fmtDateTime(q.data.call.started_at)}</p>
        </div>
      </div>
      <CallDetails d={q.data} reload={q.reload} />
    </div>
  );
}
