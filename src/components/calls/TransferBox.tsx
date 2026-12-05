"use client";
import { deptLabel } from "@/lib/utils/dept-label";
import { useEffect, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { Button, Card, Field, useToast } from "../common/ui";
import { apiFetch, newKey, useApi } from "@/hooks/useApi";
import { Select, type Option } from "../common/form";
import { agentChoices, deptChoices, membersOf, pickAgent, pickDept } from "@/lib/utils/agent-dept";
import { canCallbackTransfer, currentAgentId, isOngoing } from "@/lib/routing/transfer-rules";
import type { getCallDetail } from "@/lib/services/call.service";
import type { Department, DialResult, TeamMember } from "@/types";

type MemberRow = TeamMember & { departments?: { id: string; name: string; ivr_key: number | null }[] };
type Detail = Awaited<ReturnType<typeof getCallDetail>>;

const RESULTS: Option[] = [{ value: "answered", label: "Answered" }, { value: "busy", label: "Busy" }, { value: "no_answer", label: "No answer" }];
/** "callback": TeleCRM rings the colleague, then the client. "record": the agent already transferred on the handset. */
type Mode = "callback" | "record";

/**
 * Transfer a call (call page and the dashboard's "On a call now" panel). Shown only while the
 * call is with an agent, even before Exotel reports it answered (see lib/routing/transfer-rules.ts).
 * After the call ends it shows only a call-back that is still connecting (the agent hangs up right
 * after starting it), and otherwise nothing.
 */
/** `compact` (2026-12-02, the Transfer pop-up): only "Transfer to" + the button and a one-line hint. */
export function TransferBox({ d, reload, title = true, compact = false, onDone }: { d: Detail; reload: () => void; title?: boolean; compact?: boolean; onDone?: () => void }) {
  const toast = useToast();
  const c = d.call;
  const team = useApi<MemberRow[]>("/api/team");
  const depts = useApi<Department[]>("/api/departments");
  // every active member is listed (2026-12-04): the call's department no longer narrows the list
  const [to, setTo] = useState(""), [dept, setDept] = useState(""), [result, setResult] = useState<DialResult>("answered");
  const [busy, setBusy] = useState(false);
  const [toErr, setToErr] = useState("");
  // recording a handset transfer needs the IVR session in "connected"; call-back works for any transferable call
  const connected = d.session?.state === "connected";
  const [mode, setMode] = useState<Mode>("callback");
  const effMode: Mode = connected && !compact ? mode : "callback";
  const live = isOngoing(c);
  const withAgent = currentAgentId(c);
  const toName = (team.data ?? []).find((m) => m.id === to)?.full_name;
  const inFlight = d.transfers.some((t) => t.status === "initiated");
  // follow a call-back until the colleague reaches the client (or not)
  useEffect(() => { if (!inFlight) return; const t = setInterval(reload, 5000); return () => clearInterval(t); }, [inFlight, reload]);
  // agent and department pickers narrow each other (see lib/utils/agent-dept.ts)
  // everyone active except who has the call now; Available people first, then by name
  const available = (team.data ?? []).filter((m) => m.is_active && m.id !== withAgent)
    .sort((a, b) => Number(b.status === "available") - Number(a.status === "available") || a.full_name.localeCompare(b.full_name));
  const deptList = (depts.data ?? []).filter((x) => x.kind === "department");
  const agents: Option[] = agentChoices(available, dept).map((m) => ({ value: m.id, label: m.full_name, hint: [m.status, m.departments?.map((x) => x.name).join(", ")].filter(Boolean).join(" · ") }));
  const deptOpts: Option[] = [{ value: "", label: "— none —" }, ...deptChoices(available, deptList, to).map((x) => ({ value: x.id, label: deptLabel(x) }))];
  const chooseAgent = (a: string) => { const r = pickAgent(available, deptList, a, dept); setTo(r.agent); setDept(r.dept); setToErr(""); };
  const chooseDept = (v: string) => { const r = pickDept(available, v, to); setTo(r.agent); setDept(r.dept); if (r.agent) setToErr(""); };
  const deptName = deptList.find((x) => x.id === dept)?.name;
  const narrowedAgents = !!dept && membersOf(dept, available).length > 0;
  const narrowedDepts = !!to && deptOpts.length - 1 < deptList.length;

  const pending = d.transfers.find((t) => t.status === "initiated");
  // same-call transfer chosen, agent still on the line: tell them to hang up now
  if (d.sameCallTransfers && pending && !pending.callback_call_id && canCallbackTransfer(c)) {
    const note = (
      <div className="rounded-xl bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900" role="status">
        <p className="flex items-center gap-2 font-semibold">
          <span className="relative grid h-2.5 w-2.5 shrink-0"><span className="ping-dot absolute inset-0 rounded-full bg-emerald-400" /><span className="relative h-full w-full rounded-full bg-emerald-600" /></span>
          Ready: hang up now
        </p>
        <p className="mt-1">Tell the caller <b>“I am transferring you to {pending.to_name ?? "my colleague"}, please stay on the line”</b> and hang up. The caller stays on this call, hears “connecting you to {pending.to_name ?? "your colleague"}”, and {pending.to_name ?? "your colleague"}’s mobile rings.</p>
      </div>
    );
    return (
      <div id="transfer" className="scroll-mt-24">
        {title ? <Card title={<span className="flex items-center gap-2"><ArrowRightLeft className="h-4 w-4" />Transfer call</span>}>{note}</Card> : note}
      </div>
    );
  }
  if (!canCallbackTransfer(c)) {
    if (!pending) return null;
    // the call ended (the agent hung up as asked): only follow the call-back that is connecting
    const note = (
      <p className="flex items-center gap-2.5 rounded-xl bg-brand-50/70 px-3.5 py-2.5 text-sm text-brand-900" role="status">
        <span className="relative grid h-2.5 w-2.5 shrink-0"><span className="ping-dot absolute inset-0 rounded-full bg-brand-400" /><span className="relative h-full w-full rounded-full bg-brand-600" /></span>
        {!pending.callback_call_id
          ? <>The caller is being put through to <b>{pending.to_name ?? "your colleague"}</b> on the same call. The transfer is recorded by itself.</>
          : d.clientFirstTransfers
          ? <>TeleCRM is calling the client and connecting them to <b>{pending.to_name ?? "your colleague"}</b>. The transfer is recorded by itself.</>
          : <>TeleCRM is ringing <b>{pending.to_name ?? "your colleague"}</b>, then the client. The transfer is recorded by itself.</>}
      </p>
    );
    return (
      <div id="transfer" className="scroll-mt-24">
        {title ? <Card title={<span className="flex items-center gap-2"><ArrowRightLeft className="h-4 w-4" />Transfer in progress</span>}>{note}</Card> : note}
      </div>
    );
  }

  async function transfer() {
    if (!to) return setToErr("Choose an agent to transfer to");
    setBusy(true);
    try {
      if (effMode === "callback") {
        await apiFetch("/api/call/transfer/callback", {
          body: { call_id: c.id, to_member_id: to, department_id: dept || null, ...(c.is_simulated && { result }), idempotencyKey: newKey() },
        });
        toast.success(d.sameCallTransfers && live ? `Ready. Tell the caller and hang up: they will be put through to ${toName ?? "your colleague"}.`
          : live ? `Ringing ${toName ?? "your colleague"} now. Tell the caller and hang up.` : `Ringing ${toName ?? "your colleague"} now, then the client`);
      } else {
        const r = await apiFetch<{ transfer: { status: string } }>("/api/call/transfer", {
          body: { call_id: c.id, to_member_id: to, department_id: dept || null, result, idempotencyKey: newKey() },
        });
        toast.success(`Transfer ${r.transfer.status}`);
      }
      reload();
      onDone?.();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }

  const who = toName ?? "your colleague";
  const body = (
    <>
      {compact && (
        <p className="mb-3 rounded-xl bg-brand-50/70 px-3.5 py-2.5 text-sm text-brand-900">
          {live && d.sameCallTransfers ? <>Pick who takes the call, click <b>Transfer</b>, then tell the caller and hang up. The caller stays on the line and hears “connecting you to {who}”.</>
            : live ? <>Pick who takes the call, click <b>Transfer</b>, then tell the caller and hang up. {who} calls them right back.</>
            : <>TeleCRM rings {who}, then connects the client.</>}
        </p>
      )}
      {connected && !compact && (
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="How to transfer">
          {([["callback", "Call back from colleague"], ["record", "I already transferred on my phone"]] as const).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${mode === m ? "bg-brand-600 text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{label}</button>
          ))}
        </div>
      )}
      {!compact && effMode === "callback" && (live ? (d.sameCallTransfers ? (
        <ol className="mb-3 list-decimal space-y-1 rounded-xl bg-brand-50/70 py-2.5 pl-8 pr-3.5 text-sm text-brand-900">
          <li>Pick the colleague and click <b>Transfer to {who}</b>.</li>
          <li>Tell the caller <b>“I am transferring you to {toName ?? "my colleague"}, please stay on the line”</b> and hang up.</li>
          <li>The caller stays on this call and hears <b>“connecting you to {who}”</b> while {who}’s mobile rings. The transfer is recorded by itself.</li>
        </ol>
      ) : d.clientFirstTransfers ? (
        <ol className="mb-3 list-decimal space-y-1 rounded-xl bg-brand-50/70 py-2.5 pl-8 pr-3.5 text-sm text-brand-900">
          <li>Pick the colleague and click <b>Call back from {who}</b>.</li>
          <li>Tell the caller <b>“I am transferring you to {toName ?? "my colleague"}, we will call you right back”</b> and hang up.</li>
          <li>TeleCRM calls the client back. They hear <b>“connecting you to {who}”</b> with hold music while {who}’s mobile rings. The transfer is recorded by itself.</li>
        </ol>
      ) : (
        <ol className="mb-3 list-decimal space-y-1 rounded-xl bg-brand-50/70 py-2.5 pl-8 pr-3.5 text-sm text-brand-900">
          <li>Pick the colleague and click <b>Call back from {who}</b>: their mobile rings now.</li>
          <li>Tell the caller <b>“{toName ?? "my colleague"} will call you right back”</b> and hang up.</li>
          <li>When {who} picks up, TeleCRM calls the client and connects them. The transfer is recorded by itself.</li>
        </ol>
      )
      ) : (
        <p className="mb-3 rounded-xl bg-brand-50/70 px-3.5 py-2.5 text-sm text-brand-900">
          TeleCRM rings {who}’s mobile, and when they pick up, calls the client and connects them. The transfer is recorded by itself.
        </p>
      ))}
      <div className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
        <Field label={compact ? "Transfer to" : "To agent"} error={toErr} required hint={narrowedAgents ? `Showing ${deptName} members — clear the department to see everyone` : effMode === "callback" ? "Must be Available with a mobile number" : undefined}><Select value={to} onChange={chooseAgent} options={[{ value: "", label: "— choose —" }, ...agents]} placeholder="— choose —" invalid={!!toErr} aria-label="To agent" searchPlaceholder="Search team…" /></Field>
        {!compact && <Field label="Department" hint={narrowedDepts ? "Showing this agent's departments only" : "Answered transfer to a member seeds sticky"}><Select value={dept} onChange={chooseDept} options={deptOpts} aria-label="Department" /></Field>}
        {(effMode === "record" || c.is_simulated) && (
          <Field label={c.is_simulated ? (effMode === "callback" ? "Simulated: did the client answer?" : "Simulated result") : "Did they take the call?"} hint={c.is_simulated ? undefined : "Transfer on your phone first, then record the outcome"}><Select value={result} onChange={(r) => setResult(r as DialResult)} options={RESULTS} aria-label="Transfer result" /></Field>
        )}
      </div>
      <Button className="mt-3" loading={busy} disabled={inFlight} onClick={transfer}>
        <ArrowRightLeft className="h-4 w-4" />{inFlight ? "Call-back in progress…" : effMode === "callback" ? (compact || (d.sameCallTransfers && live) ? `Transfer to ${toName ?? "colleague"}` : `Call back from ${toName ?? "colleague"}`) : "Record transfer"}
      </Button>
    </>
  );
  return (
    <div id="transfer" className="@container scroll-mt-24">
      {title ? <Card title={<span className="flex items-center gap-2"><ArrowRightLeft className="h-4 w-4" />Transfer call</span>}>{body}</Card> : body}
    </div>
  );
}
