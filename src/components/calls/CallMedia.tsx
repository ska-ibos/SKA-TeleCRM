"use client";
import { useState } from "react";
import { ChevronDown, FileText, Mic } from "lucide-react";
import { ErrorBox, Loading, cx } from "../common/ui";
import { useApi } from "@/hooks/useApi";
import { fmtDateTime } from "@/lib/utils/date";
import { RecordingTranscript } from "./RecordingTranscript";
import type { getCallDetail } from "@/lib/services/call.service";

type Detail = Awaited<ReturnType<typeof getCallDetail>>;

/** The call's recordings, each with its transcript, loaded only when opened. */
function Media({ callId }: { callId: string }) {
  const q = useApi<Detail>(`/api/calls?id=${callId}`);
  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading rows={2} />;
  const recs = q.data.recordings;
  if (!recs.length) return <p className="text-xs text-slate-500">This call has no recording.</p>;
  return (
    <ul className="space-y-3">
      {recs.map((r) => (
        <li key={r.id} className="space-y-2">
          <p className="text-xs text-slate-500">{r.kind === "voicemail" ? "Voicemail" : "Call recording"} · {fmtDateTime(r.created_at)}</p>
          <audio controls preload="none" className="w-full" src={`/api/recordings?id=${r.id}`} />
          <RecordingTranscript r={r} enabled={q.data!.transcripts} reload={q.reload} />
        </li>
      ))}
    </ul>
  );
}

/**
 * "Recording & transcript" on an assigned call (2026-12-01): opens in place, so the colleague can
 * listen and read without leaving the Assigned Calls page. Access is checked by /api/calls
 * (being assigned a call gives access to it).
 */
export function CallMedia({ callId, recordings, transcripts }: { callId: string; recordings: number; transcripts: number }) {
  const [open, setOpen] = useState(false);
  if (!recordings) return null;
  return (
    <div className="mt-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200">
        <Mic className="h-3.5 w-3.5" />Recording{recordings > 1 ? `s (${recordings})` : ""}
        {transcripts > 0 && <><span className="text-slate-400">&amp;</span><FileText className="h-3.5 w-3.5" />transcript</>}
        <ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} />
      </button>
      {open && <div className="mt-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3"><Media callId={callId} /></div>}
    </div>
  );
}
