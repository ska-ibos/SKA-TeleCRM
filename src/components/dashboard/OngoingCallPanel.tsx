"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ExternalLink, PhoneCall } from "lucide-react";
import { Avatar, Badge, ErrorBox, Loading, cx } from "@/components/common/ui";
import { useApi } from "@/hooks/useApi";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { useUser } from "@/components/layout/UserContext";
import { CallNoteBox } from "@/components/calls/CallNoteBox";
import { TransferBox } from "@/components/calls/TransferBox";
import { currentAgentId, isOngoing } from "@/lib/routing/transfer-rules";
import { formatPhone } from "@/lib/utils/phone";
import type { EnrichedCall, getCallDetail } from "@/lib/services/call.service";

/** mm:ss (or h:mm:ss) since `iso`, ticking every second. */
function Elapsed({ iso }: { iso: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (now === null) return <span>—</span>;
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return <span className="tabular-nums">{h ? `${h}:${pad(m)}` : m}:{pad(sec)}</span>;
}

/**
 * Dashboard: the call the signed-in agent is on right now (2026-11-28), with Transfer and a note
 * box in one place. Exotel does not report "answered" until the call ends, so a call put through
 * to this agent counts as ongoing (lib/routing/transfer-rules.ts). Hidden when there is none.
 */
export function OngoingCallPanel() {
  const { user } = useUser();
  const live = useLiveCalls();
  const mine = (live.data ?? []).filter((c) => isOngoing(c) && !!user.memberId && currentAgentId(c) === user.memberId);
  const [picked, setPicked] = useState<string | null>(null);
  if (!mine.length) return null;
  const call = mine.find((c) => c.id === picked) ?? mine[0];

  return (
    <section id="on-call" className="pop-in mb-6 scroll-mt-24 overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-lift">
      <div className="flex flex-wrap items-center gap-3 border-b border-emerald-100 bg-emerald-50/70 px-5 py-3">
        <span className="relative grid h-9 w-9 place-items-center rounded-full bg-emerald-500 text-white">
          <span className="ping-dot absolute inset-0 rounded-full bg-emerald-300" />
          <PhoneCall className="relative h-4 w-4" />
        </span>
        <div>
          <p className="font-display text-lg font-medium leading-tight text-emerald-900">On a call now</p>
          <p className="text-xs text-emerald-800/80">Transfer it or write a note without leaving the dashboard. To end the call, hang up on your mobile: Exotel can't cut a call from TeleCRM.</p>
        </div>
        {mine.length > 1 && (
          <div className="ml-auto flex flex-wrap gap-1.5" role="tablist" aria-label="Your live calls">
            {mine.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={c.id === call.id} onClick={() => setPicked(c.id)}
                className={cx("rounded-full px-3 py-1 text-xs font-semibold transition", c.id === call.id ? "bg-emerald-600 text-white" : "bg-white text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100")}>
                {c.client_name ?? formatPhone(c.direction === "inbound" ? c.from_number : c.to_number)}
              </button>
            ))}
          </div>
        )}
      </div>
      <OngoingCall key={call.id} call={call} />
    </section>
  );
}

function OngoingCall({ call }: { call: EnrichedCall }) {
  const q = useApi<Awaited<ReturnType<typeof getCallDetail>>>(`/api/calls?id=${call.id}`, 5000);
  const number = call.direction === "inbound" ? call.from_number : call.to_number;
  return (
    <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Avatar name={call.client_name ?? "?"} size="lg" />
          <div className="min-w-0">
            <p className="truncate font-display text-xl font-medium">{call.client_name ?? "Unknown caller"}</p>
            <p className="font-mono text-sm text-slate-500">{formatPhone(number)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="green">{call.direction === "inbound" ? "Incoming" : "Outgoing"} · <Elapsed iso={call.started_at} /></Badge>
          {call.department_name && <Badge tone="blue">{call.department_name}</Badge>}
          {call.status === "queued" && <Badge tone="amber">caller on hold</Badge>}
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link className="link inline-flex items-center gap-1" href={`/calls/${call.id}`}><ExternalLink className="h-3.5 w-3.5" />Call details</Link>
          {call.client_id && <Link className="link inline-flex items-center gap-1" href={`/clients/${call.client_id}`}><ExternalLink className="h-3.5 w-3.5" />Client</Link>}
        </div>
        <div className="border-t border-slate-100 pt-3"><CallNoteBox callId={call.id} clientId={call.client_id ?? null} /></div>
      </div>
      <div className="min-w-0 rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold">Transfer this call</p>
        {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : !q.data ? <Loading rows={3} /> : <TransferBox d={q.data} reload={q.reload} title={false} />}
      </div>
    </div>
  );
}
