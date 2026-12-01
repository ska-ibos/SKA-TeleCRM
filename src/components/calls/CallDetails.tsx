"use client";
import Link from "next/link";
import { useState } from "react";
import { Avatar, Badge, Button, Card, Trail, statusTone, useToast } from "../common/ui";
import { apiFetch } from "@/hooks/useApi";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime, fmtDuration } from "@/lib/utils/date";
import { Ext } from "../common/Ext";
import type { getCallDetail } from "@/lib/services/call.service";
import { CharCount } from "../common/form";
import { CallerContext } from "./CallerContext";
import { LinkClient } from "./LinkClient";
import { RecordingTranscript } from "./RecordingTranscript";
import { useUser } from "../layout/UserContext";
import { TransferBox } from "./TransferBox";
import { AssignCallBox } from "./AssignCallBox";

type Detail = Awaited<ReturnType<typeof getCallDetail>>;

export function CallDetails({ d, reload }: { d: Detail; reload: () => void }) {
  const toast = useToast();
  const { can } = useUser();
  const c = d.call;
  const [note, setNote] = useState("");
  async function addNote() {
    if (!note.trim()) return toast.error("Write the note first");
    try { await apiFetch("/api/notes", { body: { client_id: c.client_id ?? null, call_id: c.id, body: note.trim() } }); setNote(""); toast.success("Note saved"); reload(); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <div className="@container"><div className="grid gap-6 @4xl:grid-cols-3">
      <Card title="Call" className="self-start @4xl:col-span-1">
        <div className="mb-4 flex flex-wrap gap-1.5">
          <Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge>
          {c.after_hours && <Badge tone="indigo">after hours</Badge>}
          {c.is_simulated && <Badge tone="amber">Simulation</Badge>}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm">
          {([
            ["Direction", <span key="d" className="capitalize">{c.direction}</span>], ["From", <span key="f" className="font-mono text-[13px]">{formatPhone(c.from_number)}</span>], ["To", <span key="t" className="font-mono text-[13px]">{formatPhone(c.to_number)}</span>],
            ["Client", c.client_id ? <Link key="c" className="link" href={`/clients/${c.client_id}`}>{c.client_name}</Link> : "Unknown caller"],
            ["IVR input", c.ivr_input ?? "—"], ["Department", c.department_name ?? "—"], ["Agent", c.agent_name ? <span key="a">{c.agent_name}<Ext value={c.agent_extension} /></span> : "—"],
            ["Started", fmtDateTime(c.started_at)], ["Answered", fmtDateTime(c.answered_at)], ["Ended", fmtDateTime(c.ended_at)],
            ["Duration", fmtDuration(c.duration_sec)], ["Provider", c.provider],
          ] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}
        </dl>
      </Card>

      <div className="space-y-6 @4xl:col-span-2">
        <Card title={c.client_name ? `${c.client_name} — history & who to transfer to` : "Caller history"}>
          {!c.client_id && can("clients:write") && <LinkClient callId={c.id} phone={c.direction === "inbound" ? c.from_number : c.to_number} onLinked={reload} />}
          <CallerContext key={`${c.id}-${c.client_id ?? ""}`} callId={c.id} />
        </Card>

        {d.recordings.length > 0 && (
          <Card title="Recordings">
            <ul className="space-y-3">
              {d.recordings.map((r) => (
                <li key={r.id} className="space-y-2">
                  <p className="text-xs text-slate-500">{r.kind === "voicemail" ? "Voicemail" : "Call recording"} · {fmtDateTime(r.created_at)}{r.archived ? " · archived" : ""}</p>
                  <audio controls preload="none" className="w-full" src={`/api/recordings?id=${r.id}`} />
                  <RecordingTranscript r={r} enabled={d.transcripts} reload={reload} />
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card title="Routing trail">
          <p className="mb-4 rounded-xl bg-brand-50/70 px-3.5 py-2.5 text-sm font-medium text-brand-800">{c.route_reason ?? "—"}</p>
          <Trail items={d.session?.context.trail ?? []} />
        </Card>

        <TransferBox d={d} reload={reload} />

        {d.transfers.length > 0 && (
          <Card title="Transfers">
            <ul className="space-y-2 text-sm">{d.transfers.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-500">{fmtDateTime(t.created_at)}</span> {t.from_name ?? "IVR"} → <b className="font-semibold">{t.to_name}</b><Ext value={t.to_extension} />
                <Badge tone={statusTone(t.status)}>{t.callback_call_id && t.status === "initiated" ? "calling back…" : t.status.replace("_", " ")}</Badge>
                {t.callback_call_id && <Link className="link text-xs" href={`/calls/${t.callback_call_id}`}>call-back call</Link>}
              </li>
            ))}</ul>
          </Card>
        )}

        <AssignCallBox d={d} reload={reload} />

        <Card title="Call notes">
          {d.notes.map((n) => (
            <div key={n.id} className="mb-3 flex gap-3 text-sm">
              <Avatar name={n.author_name ?? "System"} size="sm" />
              <p className="min-w-0"><b className="font-semibold">{n.author_name ?? "System"}</b> <span className="text-xs text-slate-500">{fmtDateTime(n.created_at)}</span><br /><span className="whitespace-pre-wrap break-words">{n.body}</span></p>
            </div>
          ))}
          <textarea className="input mt-1 min-h-20" maxLength={5000} placeholder={c.client_id ? "Add a note for this call" : "Add a note for this call. It moves to the client once the caller is linked"} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="mt-2 flex items-center justify-between"><CharCount value={note} max={5000} /><Button disabled={!note.trim()} onClick={addNote}>Save note</Button></div>
        </Card>
      </div>
    </div></div>
  );
}
