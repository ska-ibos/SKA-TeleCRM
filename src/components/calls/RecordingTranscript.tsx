"use client";
import { useEffect, useRef, useState } from "react";
import { Copy, FileText, Loader2, RotateCcw } from "lucide-react";
import { apiFetch } from "@/hooks/useApi";
import { Badge, Button, useToast } from "../common/ui";

export interface TranscriptInfo {
  id: string;
  transcript: string | null; transcript_en: string | null; transcript_language: string | null;
  transcript_status: "working" | "done" | "failed" | null; transcript_error: string | null; transcript_on_drive: boolean;
}

/**
 * Transcript under a recording on the call page. A recording without one is sent for
 * transcription automatically when the page shows it (once per page view); a failed one gets
 * a "Try again" button. Text is shown as spoken and/or in English, with [mm:ss] times.
 */
export function RecordingTranscript({ r, enabled, reload }: { r: TranscriptInfo; enabled: boolean; reload: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);
  const both = !!r.transcript && !!r.transcript_en;
  const [tab, setTab] = useState<"spoken" | "en">(r.transcript ? "spoken" : "en");

  async function run(retry = false) {
    setBusy(true);
    try {
      const res = await apiFetch<{ status: string; reason?: string }>("/api/recordings/transcribe", { body: { recording_id: r.id, ...(retry && { retry: true }) } });
      if (res.status === "failed" && retry) toast.error(res.reason ?? "The transcript could not be made");
    } catch (e) {
      if (retry) toast.error((e as Error).message);
    } finally { setBusy(false); reload(); }
  }

  // start automatically for a recording that has no transcript yet
  useEffect(() => {
    if (!enabled || asked.current || r.transcript_status !== null) return;
    asked.current = true;
    void run();
  }, [enabled, r.transcript_status]); // eslint-disable-line react-hooks/exhaustive-deps

  // another viewer (or the batch job) is working on it: check back
  useEffect(() => {
    if (r.transcript_status !== "working") return;
    const t = setInterval(reload, 6000);
    return () => clearInterval(t);
  }, [r.transcript_status, reload]);

  if (!enabled && r.transcript_status !== "done") {
    return <p className="text-xs text-slate-500">Transcripts are off. An admin can turn them on by adding GROQ_API_KEY on the server.</p>;
  }
  if (busy || r.transcript_status === "working" || r.transcript_status === null) {
    return <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />Making the transcript… this usually takes under a minute.</p>;
  }
  if (r.transcript_status === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-rose-600">Transcript failed: {r.transcript_error ?? "unknown error"}</span>
        <Button size="sm" variant="secondary" onClick={() => run(true)}><RotateCcw className="mr-1 h-3.5 w-3.5" />Try again</Button>
      </div>
    );
  }
  const text = tab === "en" ? r.transcript_en : r.transcript;
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="flex items-center gap-1 font-semibold text-slate-700"><FileText className="h-3.5 w-3.5" />Transcript</span>
        {r.transcript_language && <Badge tone="slate">{r.transcript_language}</Badge>}
        {r.transcript_on_drive && <Badge tone="green">saved on Drive</Badge>}
        {both && (
          <span className="ml-auto flex gap-1" role="tablist" aria-label="Transcript language">
            {([["spoken", "As spoken"], ["en", "English"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`rounded-md px-2 py-1 font-semibold transition ${tab === k ? "bg-brand-600 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`}>{label}</button>
            ))}
          </span>
        )}
        <button type="button" aria-label="Copy transcript" title="Copy transcript" className={`${both ? "" : "ml-auto "}rounded-md p-1 text-slate-500 transition hover:bg-white`}
          onClick={() => { void navigator.clipboard?.writeText(text ?? "").then(() => toast.success("Transcript copied")).catch(() => toast.error("Could not copy")); }}>
          <Copy className="h-3.5 w-3.5" />
        </button>
      </div>
      <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800">{text}</pre>
      <p className="mt-2 text-[11px] text-slate-400">Made by speech recognition; names and numbers may be misheard.</p>
    </div>
  );
}
