"use client";
import { useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { ErrorBox, Loading, Modal, cx } from "../common/ui";
import { TransferBox } from "./TransferBox";
import type { getCallDetail } from "@/lib/services/call.service";

type Detail = Awaited<ReturnType<typeof getCallDetail>>;

/**
 * Transfer from wherever the call shows (2026-12-02): a pop-up with only "Transfer to" and the
 * button, instead of going to the call's page. Re-reads the call every 5 s while open, so it
 * says so when the call ends.
 */
export function TransferDialog({ callId, open, onClose }: { callId: string; open: boolean; onClose: () => void }) {
  const q = useApi<Detail>(open ? `/api/calls?id=${callId}` : null, 5000);
  return (
    <Modal open={open} onClose={onClose} title="Transfer call">
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : !q.data ? <Loading rows={2} /> : (
        <TransferOrEnded d={q.data} reload={q.reload} onDone={onClose} />
      )}
    </Modal>
  );
}

function TransferOrEnded({ d, reload, onDone }: { d: Detail; reload: () => void; onDone: () => void }) {
  const caller = d.call.client_name ?? d.call.from_number;
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">Caller: <b className="text-slate-900">{caller}</b>{d.call.agent_name ? <> · with {d.call.agent_name}</> : null}</p>
      {d.call.ended_at && !d.transfers.some((t) => t.status === "initiated")
        ? <p className="rounded-xl bg-slate-50 px-3.5 py-3 text-sm text-slate-600">This call has ended, so it can no longer be transferred.</p>
        : <TransferBox d={d} reload={reload} title={false} compact onDone={onDone} />}
    </>
  );
}

/** A small "Transfer" button that opens the pop-up. Stops the click from reaching a surrounding link. */
export function TransferButton({ callId, className, label = "Transfer" }: { callId: string; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
        className={cx("inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700", className)}>
        <ArrowRightLeft className="h-3.5 w-3.5" />{label}
      </button>
      {open && <TransferDialog callId={callId} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
