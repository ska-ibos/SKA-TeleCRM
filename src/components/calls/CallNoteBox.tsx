"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, useToast } from "../common/ui";
import { CharCount } from "../common/form";
import { apiFetch } from "@/hooks/useApi";

const MAX = 5000; // same limit as noteSchema and the tc_notes check constraint

/**
 * Quick note on the call that is ringing / in progress (screen-pop). Saved as a client note
 * tied to this call, so it shows on the call page, the client page and the Notes list.
 * Unknown callers get a call-only note that moves onto the client when the number is linked.
 */
export function CallNoteBox({ callId, clientId }: { callId: string; clientId: string | null }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const text = note.trim();

  async function save() {
    if (!text) return toast.error("Write the note first");
    if (text.length > MAX) return toast.error(`Notes can be at most ${MAX} characters`);
    setBusy(true);
    try {
      await apiFetch("/api/notes", { body: { client_id: clientId, call_id: callId, body: text } });
      setNote("");
      setSaved((n) => n + 1);
      toast.success("Note saved to this call");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label className="text-xs font-medium text-slate-600" htmlFor={`call-note-${callId}`}>Call note</label>
      <textarea
        id={`call-note-${callId}`}
        className="input mt-1 min-h-16 text-sm"
        maxLength={MAX}
        placeholder="What is the client calling about?"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save(); }}
      />
      {!clientId && <p className="mt-1 text-[11px] text-slate-500">Unknown caller: the note stays on this call and moves to the client once the number is linked (<Link className="link" href={`/calls/${callId}`}>call page</Link>).</p>}
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-xs text-slate-400">{saved ? `${saved} saved · ` : ""}<CharCount value={note} max={MAX} /></span>
        <Button size="sm" loading={busy} disabled={!text || busy} onClick={save}>Save note</Button>
      </div>
    </div>
  );
}
