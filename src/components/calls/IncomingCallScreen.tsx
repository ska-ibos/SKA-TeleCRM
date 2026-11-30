"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PhoneIncoming, Volume2, VolumeX, X } from "lucide-react";
import { useLiveCalls } from "@/hooks/useLiveCalls";
import { useUser } from "../layout/UserContext";
import { formatPhone } from "@/lib/utils/phone";
import { notifyDesktop, ringBurst, ringingFor, RING_EVERY_MS, RING_MAX_MS } from "@/lib/utils/alerts";
import { Avatar, Badge } from "../common/ui";
import { CallerContext } from "./CallerContext";
import { CallNoteBox } from "./CallNoteBox";

/**
 * Screen-pop: shows the caller's CRM record when a call is ringing for the signed-in agent,
 * plays a ringtone while it rings (until answered, dismissed or muted) and, when the agent is
 * in another tab or app, shows a desktop notification "You are getting a call".
 */
export function IncomingCallScreen() {
  const { user } = useUser();
  const { data } = useLiveCalls();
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

  if (!c) return null;
  return (
    <div className="slide-in-right fixed left-4 right-4 top-20 z-50 overflow-hidden rounded-2xl bg-white shadow-pop ring-1 ring-brand-200 sm:left-auto sm:w-96">
      <div className="relative flex items-center justify-between overflow-hidden bg-brand-900 px-4 py-3 text-white">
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
      <div className="space-y-3 p-4 text-sm">
        <div className="flex items-center gap-3">
          <Avatar name={c.client_name ?? "Unknown caller"} />
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-medium leading-tight">{c.client_name ?? "Unknown caller"}</p>
            <p className="font-mono text-xs text-slate-500">{formatPhone(c.from_number)}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {c.department_name && <Badge tone="indigo">{c.department_name}</Badge>}
          {c.is_simulated && <Badge tone="amber">Simulation</Badge>}
        </div>
        <p className="text-xs text-slate-500">{c.route_reason}</p>
        <div className="max-h-64 overflow-y-auto border-t border-slate-100 pt-3"><CallerContext key={c.id} callId={c.id} compact /></div>
        <div className="border-t border-slate-100 pt-3"><CallNoteBox key={c.id} callId={c.id} clientId={c.client_id ?? null} /></div>
        <div className="flex gap-3 border-t border-slate-100 pt-3 text-sm">
          {c.client_id && <Link className="link" href={`/clients/${c.client_id}`}>Open client</Link>}
          <Link className="link" href={`/calls/${c.id}`}>Call details</Link>
          <Link className="link font-semibold" href="/dashboard#on-call">Transfer</Link>
        </div>
      </div>
    </div>
  );
}
