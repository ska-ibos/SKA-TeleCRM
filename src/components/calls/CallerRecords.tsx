"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, FileText, FolderOpen, Mic, StickyNote } from "lucide-react";
import { Badge, ErrorBox, Loading, cx, statusTone } from "../common/ui";
import { useApi } from "@/hooks/useApi";
import { fmtDateTime, fmtDuration } from "@/lib/utils/date";
import { RecordingTranscript } from "./RecordingTranscript";
import type { assignmentRecords } from "@/lib/services/call-assignment.service";

type Records = Awaited<ReturnType<typeof assignmentRecords>> & { transcripts: boolean };

function RecordsBody({ assignmentId }: { assignmentId: string }) {
  const q = useApi<Records>(`/api/calls/assigned?records=${assignmentId}`);
  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading rows={3} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {d.calls.map((c) => (
          <li key={c.id} className={cx("rounded-xl border bg-white p-3", c.assigned ? "border-brass-300" : "border-slate-100")}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={cx("grid h-6 w-6 place-items-center rounded-full", c.direction === "outbound" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700")}>
                {c.direction === "outbound" ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownLeft className="h-3.5 w-3.5" />}
              </span>
              <b className="text-slate-800">{fmtDateTime(c.started_at)}</b>
              <Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge>
              {c.assigned && <Badge tone="amber">assigned call</Badge>}
              <span className="text-slate-500">{fmtDuration(c.duration_sec)} · {c.agent_name ?? "no agent"}</span>
              <Link href={`/calls/${c.id}`} className="link ml-auto">Open</Link>
            </div>
            {c.recordings.length > 0 ? (
              <div className="mt-2 space-y-3">
                {c.recordings.map((r) => (
                  <div key={r.id} className="space-y-2">
                    <audio controls preload="none" className="w-full" src={`/api/recordings?id=${r.id}`} aria-label={`${r.kind === "voicemail" ? "Voicemail" : "Recording"} of ${fmtDateTime(c.started_at)}`} />
                    <RecordingTranscript r={r} enabled={d.transcripts} reload={q.reload} />
                  </div>
                ))}
              </div>
            ) : <p className="mt-1.5 text-xs text-slate-400">No recording{c.status === "missed" ? " (missed call)" : ""}.</p>}
          </li>
        ))}
      </ul>
      {d.notes.length > 0 && (
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><StickyNote className="h-3.5 w-3.5" />Notes</p>
          <ul className="space-y-2">
            {d.notes.map((x) => (
              <li key={x.id} className="rounded-xl bg-amber-50/60 px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap break-words text-slate-800">{x.body}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{x.author_name ?? "—"} · {fmtDateTime(x.created_at)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The caller's records on an assigned-call card (2026-12-01): all their calls with this client /
 * number, with recordings, transcripts and notes, shared with the colleague the call is assigned
 * to. Opens in place; loaded only when opened.
 */
export function CallerRecords({ assignmentId, calls, recordings, transcripts, defaultOpen = false }:
  { assignmentId: string; calls: number; recordings: number; transcripts: number; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mt-3">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1.5 text-xs font-semibold text-brand-800 transition hover:bg-brand-100">
        <FolderOpen className="h-3.5 w-3.5" />Caller&apos;s records
        <span className="font-normal text-brand-700">· {calls} call{calls === 1 ? "" : "s"}</span>
        <span className="inline-flex items-center gap-0.5 font-normal text-brand-700">· <Mic className="h-3 w-3" />{recordings}</span>
        <span className="inline-flex items-center gap-0.5 font-normal text-brand-700">· <FileText className="h-3 w-3" />{transcripts}</span>
        <ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} />
      </button>
      {open && <div className="mt-2 rounded-2xl border border-slate-100 bg-slate-50/60 p-3"><RecordsBody assignmentId={assignmentId} /></div>}
    </div>
  );
}
