"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightLeft, PhoneIncoming, Volume2, VolumeX, X } from "lucide-react";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { useUser } from "../layout/UserContext";
import { formatPhone } from "@/lib/utils/phone";
import { notifyDesktop, ringBurst, ringingFor, RING_EVERY_MS, RING_MAX_MS } from "@/lib/utils/alerts";
import { Avatar, Badge } from "../common/ui";
import { CallerContext } from "./CallerContext";
import { CallNoteBox } from "./CallNoteBox";
import { TransferDialog } from "./TransferDialog";

/**
 * Screen-pop: shows the caller's CRM record when a call is ringing for the signed-in agent,
 * plays a ringtone while it rings (until answered, dismissed or muted) and, when the agent is
 * in another tab or app, shows a desktop notification "You are getting a call".
 */
export function IncomingCallScreen() {
  const { user } = useUser();
  const { data, reload } = useLiveCalls();
  // the Transfer pop-up outlives this one (the ring window can end while the agent picks a colleague)
  const [transferId, setTransferId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [muted, setMuted] = useState<string[]>([]);
  // re-checked every few seconds, so a ring that went stale disappears without new data
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(t); }, []);
  const ringing = ringingFor(data, user.memberId, dismissed, now);
  const c = ringing[0];
  const caller = c ? (c.client_name ?? formatPhone(c.from_number)) : "";
  const sound = !!c && !muted.includes(c.id);

  // desktop notification, once per call
  useEffect(() => {
    if (!c) return;
    const n = notifyDesktop(`You are getting a call: ${caller}`, {
      body: [c.department_name, "Pick up on your mobile. TeleCRM has the caller's details."].filter(Boolean).join(" · "),
      tag: `tc-call-${c.id}`, onlyWhenAway: true, requireInteraction: true,
    });
    return () => n?.close(); // close it once the call stops ringing
  }, [c?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ringtone while the call rings
  useEffect(() => {
    if (!c || !sound) return;
    const started = Date.now();
    ringBurst();
    const t = setInterval(() => { if (Date.now() - started > RING_MAX_MS) clearInterval(t); else ringBurst(); }, RING_EVERY_MS);
    return () => clearInterval(t);
  }, [c?.id, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  // While it rings, ask the server (which asks Exotel) every 4 s whether the call is still on:
  // Exotel says nothing when the caller hangs up during the ring, so the pop-up used to stay
  // 30-60 s after the call ended (2026-12-02).
  useEffect(() => {
    if (!c) return;
    const id = c.id;
    const t = setInterval(() => { void fetch(`/api/calls?id=${id}`).then(() => reload()).catch(() => undefined); }, 4_000);
    return () => clearInterval(t);
  }, [c?.id, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const transfer = transferId ? <TransferDialog callId={transferId} open onClose={() => setTransferId(null)} /> : null;
  if (!c) return transfer;
  return (
    <>
    {transfer}
    // fits the screen on any size: header and actions stay put, the middle scrolls (2026-12-01)
    <div role="alertdialog" aria-label={`You are getting a call from ${caller}`}
      className="slide-in-right fixed inset-x-3 top-3 z-[60] flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-pop ring-1 ring-brand-200 sm:inset-x-auto sm:right-4 sm:top-20 sm:max-h-[calc(100dvh-6rem)] sm:w-[26rem]">
      <div className="relative flex shrink-0 items-center justify-between overflow-hidden bg-brand-900 px-4 py-3 text-white">
        <span className="flex items-center gap-3 text-sm font-semibold">
          <span className="relative grid h-7 w-7 place-items-center rounded-full bg-brass-300 text-brand-950">
            <span className="ping-dot absolute inset-0 rounded-full bg-brass-300" />
            <PhoneIncoming className="animate-ring relative h-3.5 w-3.5" />
          </span>
          You are getting a call
        </span>
        <span className="flex items-center gap-1">
          <button onClick={() => setMuted((m) => sound ? [...m, c.id] : m.filter((x) => x !== c.id))} aria-label={sound ? "Mute ringtone" : "Unmute ringtone"} title={sound ? "Mute ringtone" : "Unmute ringtone"} className="rounded-lg p-1 transition hover:bg-white/10">
            {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button onClick={() => setDismissed((d) => [...d, c.id])} aria-label="Dismiss" className="rounded-lg p-1 transition hover:bg-white/10"><X className="h-4 w-4" /></button>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-b border-slate-100 px-4 py-3">
        <Avatar name={c.client_name ?? "Unknown caller"} />
        <div className="min-w-0 flex-1">
          <p className="break-words font-display text-lg font-medium leading-tight">{c.client_name ?? "Unknown caller"}</p>
          <p className="font-mono text-sm text-slate-600">{formatPhone(c.from_number)}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {c.department_name && <Badge tone="indigo">{c.department_name}</Badge>}
          {c.is_simulated && <Badge tone="amber">Test</Badge>}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 text-sm">
        {c.route_reason && <p className="break-words text-xs text-slate-500">{c.route_reason}</p>}
        <CallerContext key={c.id} callId={c.id} compact />
        <div className="border-t border-slate-100 pt-3"><CallNoteBox key={c.id} callId={c.id} clientId={c.client_id ?? null} /></div>
      </div>
      <div className="grid shrink-0 grid-cols-3 gap-2 border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-center text-xs font-semibold">
        {c.client_id ? <Link className="rounded-lg px-2 py-1.5 text-brand-700 transition hover:bg-white" href={`/clients/${c.client_id}`}>Open client</Link> : <span />}
        <Link className="rounded-lg px-2 py-1.5 text-brand-700 transition hover:bg-white" href={`/calls/${c.id}`}>Call details</Link>
        <button type="button" onClick={() => { setTransferId(c.id); setDismissed((d) => [...d, c.id]); }} className="inline-flex items-center justify-center gap-1 rounded-lg bg-brand-600 px-2 py-1.5 text-white transition hover:bg-brand-700"><ArrowRightLeft className="h-3.5 w-3.5" />Transfer</button>
      </div>
    </div>
    </>
  );
}
