"use client";
import { useState } from "react";
import { PhoneOutgoing } from "lucide-react";
import { Button, Field, Modal, cx, useToast } from "../common/ui";
import { apiFetch, newKey, useApi } from "@/hooks/useApi";
import { useUser } from "../layout/UserContext";
import { formatPhone, normalizePhone } from "@/lib/utils/phone";
import { Select, type Option } from "../common/form";
import type { DialResult, TeamMember } from "@/types";

/** Click-to-call through the CRM. In simulation mode the outcome is chosen here. */
export function OutboundDialog({ open, onClose, phones, onDone, at }: { open: boolean; onClose: () => void; phones: string[]; onDone?: () => void; at?: string }) {
  const { user } = useUser();
  const live = Boolean(user.liveTelephony);
  const toast = useToast();
  const team = useApi<TeamMember[]>(open ? "/api/team" : null);
  const [agent, setAgent] = useState(user.memberId ?? "");
  const [to, setTo] = useState(phones[0] ?? "");
  const [result, setResult] = useState<DialResult>("no_answer");
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const agents: Option[] = (team.data ?? []).filter((m) => m.is_active).map((m) => ({ value: m.id, label: m.full_name, hint: m.status }));
  const numbers: Option[] = [...new Set(phones)].map((p) => ({ value: p, label: formatPhone(p) }));
  const OUTCOMES: Option[] = [{ value: "no_answer", label: "Client did not answer (missed call)" }, { value: "answered", label: "Client answered" }, { value: "busy", label: "Client busy" }, { value: "failed", label: "Failed" }];

  async function call() {
    const errs: Record<string, string> = {};
    if (!agent) errs.agent = "Choose the agent placing the call";
    if (!normalizePhone(to || phones[0])) errs.to = "This client has no valid phone number";
    if (Object.keys(errs).length) return setErrors(errs);
    setBusy(true);
    try {
      await apiFetch("/api/call/outbound", { body: { agent_id: agent, to: to || phones[0], result: live ? undefined : result, at: live ? undefined : at, idempotencyKey: `${key}-${agent}-${to}-${result}` } });
      toast.success(live ? "Calling - your phone will ring first, then the client" : "Outbound call saved to history");
      onDone?.(); onClose();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title="Call client" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={call}>{live ? "Call now" : "Place call"}</Button></>}>
      <div className="space-y-4">
        {live
          ? <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-800">Exotel rings the agent's mobile first, then the client. The client sees the office number.</p>
          : <p className="rounded-xl bg-brass-100 px-3 py-2 text-xs font-semibold text-[#6f4f12]">SIMULATION — NO REAL PHONE CALL (until Exotel is configured)</p>}
        <Field label="Agent" error={errors.agent} required>
          <Select value={agent} onChange={(a) => { setAgent(a); setErrors((x) => ({ ...x, agent: "" })); }} options={agents} placeholder="— choose —" disabled={user.role === "agent"} invalid={!!errors.agent} aria-label="Agent" searchPlaceholder="Search team…" />
        </Field>
        {(phones.length > 1 || errors.to) && (
          <Field label="Number" error={errors.to}><Select value={to} onChange={setTo} options={numbers} invalid={!!errors.to} aria-label="Number" /></Field>
        )}
        {!live && (
          <Field label="Simulated outcome">
            <Select value={result} onChange={(r) => setResult(r as DialResult)} options={OUTCOMES} aria-label="Simulated outcome" />
          </Field>
        )}
      </div>
    </Modal>
  );
}

/**
 * "Call" / "Call back" on a missed call, an assigned call or a reminder (2026-12-02): opens the
 * dialog above for that number (your own phone rings first, then the client). Hidden for users
 * who may not place calls. Stops the click from reaching a surrounding link or row.
 */
export function QuickCallButton({ phone, label = "Call", className, onDone }: { phone: string | null | undefined; label?: string; className?: string; onDone?: () => void }) {
  const { can } = useUser();
  const [open, setOpen] = useState(false);
  if (!phone || !normalizePhone(phone) || !can("calls:outbound")) return null;
  return (
    <>
      <button type="button" title={`Call ${formatPhone(phone)}`} aria-label={label || `Call ${formatPhone(phone)}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
        className={cx("inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700", className)}>
        <PhoneOutgoing className="h-3.5 w-3.5" />{label}
      </button>
      {open && <OutboundDialog open onClose={() => setOpen(false)} phones={[phone]} onDone={onDone} />}
    </>
  );
}
