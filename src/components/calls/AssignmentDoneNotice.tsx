"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { CheckCircle2, X } from "lucide-react";
import { apiFetch, useApi } from "@/hooks/useApi";
import { chime, notifyDesktop } from "@/lib/utils/alerts";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime } from "@/lib/utils/date";
import type { listAssignments } from "@/lib/services/call-assignment.service";

type Row = Awaited<ReturnType<typeof listAssignments>>[number];

/**
 * Tells the person who assigned a call that the colleague has completed it (2026-12-01).
 * Polls their completed, not-yet-seen assignments every 30 s; a new one plays a chime, shows a
 * desktop notification when TeleCRM is in the background, and a card at the bottom right.
 * "OK" or "Open call" marks it seen (POST /api/calls/assigned).
 */
export function AssignmentDoneNotice() {
  const q = useApi<Row[]>("/api/calls/assigned?box=by_me&unseen=1", 30_000);
  const rows = q.data ?? [];
  const told = useRef(new Set<string>());

  useEffect(() => {
    const fresh = rows.filter((r) => !told.current.has(r.id));
    if (!fresh.length) return;
    fresh.forEach((r) => told.current.add(r.id));
    chime();
    const r = fresh[0];
    notifyDesktop(fresh.length === 1 ? `${r.assigned_to_name ?? "A colleague"} completed an assigned call` : `${fresh.length} assigned calls completed`, {
      body: r.call ? `${r.call.client_name ?? formatPhone(r.call.number)}${r.note ? ` · ${r.note.slice(0, 80)}` : ""}` : undefined,
      tag: `tc-assign-done-${r.id}`, onlyWhenAway: true,
    });
  }, [rows]);

  async function seen(ids: string[]) {
    try { await apiFetch("/api/calls/assigned", { method: "POST", body: { ids } }); } catch { /* shown again next time */ }
    q.reload();
  }

  if (!rows.length) return null;
  const top = rows[0];
  const who = top.call ? top.call.client_name ?? formatPhone(top.call.number) : "a call";
  return (
    <div role="status" aria-live="polite" className="deck-in fixed bottom-4 right-4 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-lift">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><CheckCircle2 className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
            Assigned call completed{rows.length > 1 && <span className="ml-1 text-slate-400">· 1 of {rows.length}</span>}
          </p>
          <p className="text-sm text-slate-900"><b>{top.assigned_to_name ?? "Your colleague"}</b> completed the call you assigned: <b className="break-words">{who}</b></p>
          {top.note && <p className="mt-0.5 line-clamp-2 break-words text-xs text-slate-500">Your note: {top.note}</p>}
          {top.done_at && <p className="text-xs text-slate-400">{fmtDateTime(top.done_at)}</p>}
        </div>
        <button type="button" onClick={() => seen([top.id])} aria-label="Dismiss" className="-mr-1 -mt-1 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {top.call && <Link href={`/calls/${top.call.id}`} onClick={() => void seen([top.id])} className="rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700">Open call</Link>}
        <button type="button" onClick={() => seen([top.id])} className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200">OK</button>
        {rows.length > 1 && <button type="button" onClick={() => seen(rows.map((r) => r.id))} className="ml-auto text-xs font-semibold text-slate-500 hover:text-slate-800">Clear all</button>}
      </div>
    </div>
  );
}
