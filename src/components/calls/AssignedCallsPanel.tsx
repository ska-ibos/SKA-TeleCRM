"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, FileText, Mic, RotateCcw } from "lucide-react";
import { Avatar, Badge, Button, Card, Empty, ErrorBox, Loading, Pagination, cx, enter, statusTone, useToast } from "../common/ui";
import { apiFetch, useApi } from "@/hooks/useApi";
import { usePagination } from "@/hooks/usePagination";
import { useUser } from "../layout/UserContext";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime, fmtDuration } from "@/lib/utils/date";
import type { listAssignments } from "@/lib/services/call-assignment.service";
import { CallerRecords } from "./CallerRecords";
import { ASSIGNED_CHANGED } from "./AssignNewCall";
import { QuickCallButton } from "./OutboundDialog";

type Row = Awaited<ReturnType<typeof listAssignments>>[number];
type Box = "to_me" | "by_me" | "all";

/** Calls assigned to me / by me / all (2026-11-30). Each opens the call with recording and transcript. */
export function AssignedCallsPanel({ box }: { box: Box }) {
  const toast = useToast();
  const { user } = useUser();
  const [status, setStatus] = useState<"open" | "done" | "">("open");
  const q = useApi<Row[]>(`/api/calls/assigned?box=${box}${status ? `&status=${status}` : ""}`, 30_000);
  const pg = usePagination(q.data ?? [], { pageSize: 10, resetKey: `${box}-${status}` });

  // opening "Assigned by me" counts as seeing the "completed" notices shown there (2026-12-01)
  const unseen = box === "by_me" ? (q.data ?? []).filter((a) => a.status === "done" && !a.done_seen_at).map((a) => a.id) : [];
  const unseenKey = unseen.join(",");
  useEffect(() => {
    if (!unseenKey) return;
    void apiFetch("/api/calls/assigned", { method: "POST", body: { ids: unseenKey.split(",").slice(0, 100) } }).catch(() => undefined);
  }, [unseenKey]);

  // a call assigned with "Assign a call" shows up at once (2026-12-01)
  useEffect(() => { const f = () => q.reload(); window.addEventListener(ASSIGNED_CHANGED, f); return () => window.removeEventListener(ASSIGNED_CHANGED, f); }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  async function mark(id: string, s: "open" | "done") {
    try { await apiFetch("/api/calls/assigned", { method: "PATCH", body: { id, status: s } }); toast.success(s === "done" ? "Marked done" : "Opened again"); q.reload(); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
        {([["open", "Open"], ["done", "Done"], ["", "All"]] as const).map(([v, label]) => (
          <button key={label} type="button" role="radio" aria-checked={status === v} onClick={() => setStatus(v)}
            className={cx("rounded-lg px-3 py-1.5 text-xs font-semibold transition", status === v ? "bg-brand-600 text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>{label}</button>
        ))}
      </div>
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : q.loading ? <Loading rows={4} /> : !q.data?.length ? (
        <Empty title={status === "open" ? "Nothing open" : "No assigned calls"}
          hint={box === "to_me" ? "Calls a colleague assigns to you appear here, with their note." : "Assign a call from its page: Call History → open a call → Assign this call."} />
      ) : (
        <>
          <ul key={`${pg.page}-${pg.pageSize}`} className="space-y-3">
            {pg.rows.map((a, i) => {
              const c = a.call;
              const mine = a.assigned_to === user.memberId || a.assigned_by === user.memberId;
              return (
                <li key={a.id} {...enter(i)} className={cx("row-enter rounded-2xl border p-4 transition duration-200 hover:border-brand-200", a.status === "open" ? "border-slate-200 bg-white" : "border-slate-100 bg-slate-50/60")}>
                  <div className="flex flex-wrap items-start gap-3">
                    <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-full", c?.direction === "outbound" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700")}>
                      {c?.direction === "outbound" ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <b className="font-semibold">{c?.client_name ?? "Unknown caller"}</b>
                        {c && <span className="font-mono text-xs text-slate-500">{formatPhone(c.number)}</span>}
                        <Badge tone={a.status === "open" ? "amber" : "green"}>{a.status === "done" ? "completed" : a.status}</Badge>
                        {box === "by_me" && a.status === "done" && !a.done_seen_at && <Badge tone="green">new</Badge>}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {c ? <>{fmtDateTime(c.started_at)} · {fmtDuration(c.duration_sec)} · {c.agent_name ?? "no agent"} · </> : null}
                        {box === "by_me" ? <>to <b className="font-semibold text-slate-700">{a.assigned_to_name}</b></> : <>from <b className="font-semibold text-slate-700">{a.assigned_by_name ?? "admin"}</b></>}
                        {box === "all" && <> → <b className="font-semibold text-slate-700">{a.assigned_to_name}</b></>}
                        {" "}· {fmtDateTime(a.created_at)}
                      </p>
                      {a.note && (
                        <p className="mt-2 flex gap-2 whitespace-pre-wrap break-words rounded-xl bg-brand-50/60 px-3 py-2 text-sm text-slate-800">
                          <Avatar name={a.assigned_by_name ?? "Admin"} size="sm" />
                          <span className="min-w-0">{a.note}</span>
                        </p>
                      )}
                      {c && (
                        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          {c.status && <Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge>}
                          {!c.recordings && <span className="inline-flex items-center gap-1 text-slate-400"><Mic className="h-3.5 w-3.5" />no recording</span>}
                          {a.status === "done" && a.done_at && <span className="inline-flex items-center gap-1 text-emerald-700"><FileText className="h-3.5 w-3.5" />completed {fmtDateTime(a.done_at)}</span>}
                        </p>
                      )}
                      {/* the caller's calls, recordings, transcripts and notes, shared with the assignee (2026-12-01); open on the first card */}
                      {c && <CallerRecords assignmentId={a.id} calls={c.history_calls} recordings={c.history_recordings} transcripts={c.history_transcripts} defaultOpen={box === "to_me" && i === 0 && pg.page === 1} />}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {c && a.status === "open" && <QuickCallButton phone={c.number} label="Call" className="rounded-xl px-3" />}
                      {c && <Link href={`/calls/${c.id}`} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700">Open call</Link>}
                      {mine && (a.status === "open"
                        ? <Button size="sm" variant="success" onClick={() => mark(a.id, "done")}><Check className="h-3.5 w-3.5" />Done</Button>
                        : <Button size="sm" variant="ghost" onClick={() => mark(a.id, "open")}><RotateCcw className="h-3.5 w-3.5" />Reopen</Button>)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination p={pg} noun="assigned calls" />
        </>
      )}
    </Card>
  );
}
