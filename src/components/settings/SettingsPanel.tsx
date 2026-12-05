"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { History, MessageSquareText, Music, Server, SlidersHorizontal } from "lucide-react";
import { apiFetch, ApiError, useApi } from "@/hooks/useApi";
import { Badge, Button, Card, ErrorBox, Field, Loading, Pagination, cx, enter, useToast } from "@/components/common/ui";
import { usePagination } from "@/hooks/usePagination";
import { useUser } from "@/components/layout/UserContext";
import { routingConfigSchema } from "@/lib/validations";
import { fmtDateTime } from "@/lib/utils/date";
import { CharCount, Select, zodErrors, type Option } from "@/components/common/form";
import { fillOfficeHours } from "@/lib/utils/office-hours-text";

const TIMEZONES: Option[] = (() => {
  let zones: string[] = [];
  try { zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { /* old browser */ }
  if (!zones.includes("Asia/Kolkata")) zones = ["Asia/Kolkata", ...zones];
  return zones.map((z) => ({ value: z, label: z.replace(/_/g, " "), keywords: z === "Asia/Kolkata" ? "india ist calcutta" : undefined }));
})();
const BASE_LIMITS = { known_caller: 200, recording_notice: 300, last_contact: 300, greeting: 1000, reprompt: 500, sticky_offer: 300, connecting: 300, redirecting: 300, hold: 300, voicemail: 500, after_hours: 1000 } as const;
type PromptField = PromptKey | `${PromptKey}_en` | "language_option";
const baseOf = (k: PromptField) => k.replace(/_en$/, "") as PromptKey | "language_option";
const PROMPT_LIMIT = (k: PromptField) => (k === "language_option" ? 200 : BASE_LIMITS[baseOf(k) as PromptKey]);
const PROMPT_LABELS: Record<PromptKey | "language_option", string> = { known_caller: "Known-caller welcome", recording_notice: "Recording notice", last_contact: "Last spoke with (before the menu)", sticky_offer: "Sticky-agent offer", voicemail: "Voicemail (team busy)", greeting: "Greeting menu", reprompt: "Re-prompt", after_hours: "After hours", connecting: "Connecting announcement", redirecting: "Busy / redirected", hold: "On hold (everyone busy)", language_option: "Language choice (key 0)" };
const PROMPT_HINTS: Partial<Record<PromptKey | "language_option", string>> = { after_hours: "Use {days}, {opens} and {closes}: they are filled in from the office hours above, so changing the hours changes this message.", hold: "When nobody on the CRM desk is free and the hold queue is on, before the hold music. Leave empty for music only.", language_option: "Spoken just before the menu in the main language. Pressing 0 switches the rest of the call to the other language. Leave empty to turn the choice off.", sticky_offer: "After a department key when a sticky agent exists. Use {department} and {name}; 1 = that agent, 2 = CRM desk.", voicemail: "Played when nobody could take the call.", known_caller: "Spoken first when the caller is a recognised client. {name} = client name. Leave empty to skip.", last_contact: "Played before the menu when the caller has a sticky agent (the most recent one if several departments). {name} = that person; 1 = ring them, 2 = the menu, no key = CRM desk. Leave empty to turn it off.", recording_notice: "Spoken at the start of every live call. Leave empty to skip.", connecting: "Played while an agent with an extension is rung. Use {name} and {extension}.", redirecting: "When the person the caller asked for (extension, sticky agent, key 2) is busy or offline, before the call goes to the CRM desk. {name} = that person. Leave empty to skip." };
import { PROMPT_KEYS, type CallLanguage, type PromptKey, type RoutingConfig } from "@/lib/constants";
import type { AuditLog } from "@/types";

type AuditRow = AuditLog & { actor_name: string };
type Data = { config: RoutingConfig; audit: AuditRow[]; system: { dataMode: string; telephony: string; telephonyConfigured: boolean; whatsapp: boolean; recordingsDrive: boolean; recordingsDriveProblem: string | null; transcriptsProblem: string | null; transcriptLanguage: string | null; transcriptProvider: string | null } };
const TRANSCRIPT_LABEL: Record<string, string> = { both: "as spoken + English", original: "as spoken", english: "English" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Routing configuration, IVR prompts, system status and audit (tab on Settings). */
export function SettingsPanel() {
  const { can } = useUser();
  const toast = useToast();
  const q = useApi<Data>("/api/settings");
  const [cfg, setCfg] = useState<RoutingConfig | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data) setCfg(q.data.config); }, [q.data]);
  const admin = can("settings:write");

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data || !cfg) return <Loading rows={6} />;

  async function save() {
    const r = routingConfigSchema.safeParse(cfg);
    if (!r.success) { setErrors(zodErrors(r.error)); toast.error("Please fix the highlighted settings"); return; }
    setErrors({}); setBusy(true);
    try {
      const saved = await apiFetch<{ skipped?: string[] }>("/api/settings", { method: "PUT", body: r.data });
      if (saved.skipped?.length) toast.error(`Saved, except ${saved.skipped.join(", ")}: the database needs the latest TeleCRM migration first`);
      else toast.success("Routing settings saved");
      q.reload();
    }
    catch (e) { setErrors((e as ApiError).fields); toast.error((e as Error).message); } finally { setBusy(false); }
  }
  const oh = cfg.office_hours;
  const setOh = (p: Partial<typeof oh>) => setCfg({ ...cfg, office_hours: { ...oh, ...p } });

  return (
    <>
      {admin && <div className="sticky top-16 z-10 -mt-2 mb-4 flex justify-end"><Button loading={busy} onClick={save}>Save settings</Button></div>}
      <div className="stagger grid gap-6 lg:grid-cols-3">
        <Card title={<span className="flex items-center gap-2"><Server className="h-4 w-4" />System</span>}>
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Data</dt><dd><Badge tone={q.data.system.dataMode === "supabase" ? "green" : "amber"}>{q.data.system.dataMode}</Badge></dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Telephony</dt><dd><Badge tone="indigo">{q.data.system.telephony}</Badge></dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Exotel credentials</dt><dd><Badge tone={q.data.system.telephonyConfigured && q.data.system.telephony === "exotel" ? "green" : "slate"}>{q.data.system.telephony === "exotel" && q.data.system.telephonyConfigured ? "configured" : "not configured"}</Badge></dd></div>
          </dl>
          <dl className="mt-3 space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">WhatsApp reminders</dt><dd><Badge tone={q.data.system.whatsapp ? "green" : "slate"}>{q.data.system.whatsapp ? "SendBuddy connected" : "not configured"}</Badge></dd></div>
          </dl>
          {admin && q.data.system.whatsapp && <WhatsAppTest />}
          <dl className="mt-3 space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Call recordings</dt><dd><Badge tone={q.data.system.recordingsDrive ? "green" : "slate"}>{q.data.system.recordingsDrive ? "Google Drive" : q.data.system.recordingsDriveProblem === "not configured" ? "not configured" : "setup problem"}</Badge></dd></div>
          </dl>
          {admin && q.data.system.recordingsDriveProblem && q.data.system.recordingsDriveProblem !== "not configured" && (
            <p className="mt-2 text-xs text-red-600">{q.data.system.recordingsDriveProblem}</p>
          )}
          {admin && q.data.system.recordingsDrive && <DriveTest />}
          <dl className="mt-3 space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Call transcripts</dt><dd><Badge tone={!q.data.system.transcriptsProblem ? "green" : "slate"}>{!q.data.system.transcriptsProblem ? `${q.data.system.transcriptProvider ?? "Groq"} · ${TRANSCRIPT_LABEL[q.data.system.transcriptLanguage ?? "both"]}` : q.data.system.transcriptsProblem === "not configured" ? "not configured" : "setup problem"}</Badge></dd></div>
          </dl>
          {admin && q.data.system.transcriptsProblem && q.data.system.transcriptsProblem !== "not configured" && (
            <p className="mt-2 text-xs text-red-600">{q.data.system.transcriptsProblem}</p>
          )}
          <p className="mt-3 text-xs text-slate-500">Exotel native sticky is never used — sticky routing is computed by the CRM.</p>
        </Card>

        <Card title={<span className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4" />Routing rules</span>} className="lg:col-span-2">
          <fieldset disabled={!admin} className="grid gap-4 sm:grid-cols-2">
            <Field label="Sticky validity (days)" error={errors.sticky_days}><input type="number" inputMode="numeric" min={1} max={30} step={1} className={cx("input", errors.sticky_days && "input-error")} value={Number.isNaN(cfg.sticky_days) ? "" : cfg.sticky_days} onChange={(e) => { setCfg({ ...cfg, sticky_days: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) }); setErrors((x) => ({ ...x, sticky_days: "" })); }} /></Field>
            <Field label="Re-prompts on invalid input" error={errors.max_reprompts}><input type="number" inputMode="numeric" min={0} max={3} step={1} className={cx("input", errors.max_reprompts && "input-error")} value={Number.isNaN(cfg.max_reprompts) ? "" : cfg.max_reprompts} onChange={(e) => { setCfg({ ...cfg, max_reprompts: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) }); setErrors((x) => ({ ...x, max_reprompts: "" })); }} /></Field>
            <Field label="No sticky for a department" error={errors.dept_miss_behavior} hint={cfg.dept_miss_behavior === "crm" ? "CRM desk takes the call and transfers it, which teaches the sticky agent" : "Ring the department's free members, then the CRM desk"}>
              <Select value={cfg.dept_miss_behavior} onChange={(v) => setCfg({ ...cfg, dept_miss_behavior: v as typeof cfg.dept_miss_behavior })} disabled={!admin} aria-label="No sticky for a department"
                options={[{ value: "crm", label: "Send to CRM desk" }, { value: "ring_department_group", label: "Ring the department team" }]} />
            </Field>
            <Field label="People rung at once (CRM desk / team)" error={errors.parallel_ring_max} hint="1 = one after another. More than 1 needs Exotel parallel ringing (paid add-on)"><input type="number" inputMode="numeric" min={1} max={10} step={1} className={cx("input", errors.parallel_ring_max && "input-error")} value={Number.isNaN(cfg.parallel_ring_max) ? "" : cfg.parallel_ring_max} onChange={(e) => { setCfg({ ...cfg, parallel_ring_max: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) }); setErrors((x) => ({ ...x, parallel_ring_max: "" })); }} /></Field>
            <Field label="Key 2: follow outbound calls of the last … days" error={errors.missed_call_window_days} hint="0 = no limit"><input type="number" inputMode="numeric" min={0} max={365} step={1} className={cx("input", errors.missed_call_window_days && "input-error")} value={Number.isNaN(cfg.missed_call_window_days) ? "" : cfg.missed_call_window_days} onChange={(e) => { setCfg({ ...cfg, missed_call_window_days: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) }); setErrors((x) => ({ ...x, missed_call_window_days: "" })); }} /></Field>
            <Field label="Opens" error={errors["office_hours.start"]}><input type="time" className={cx("input", errors["office_hours.start"] && "input-error")} value={oh.start} onChange={(e) => setOh({ start: e.target.value })} /></Field>
            <Field label="Closes" error={errors["office_hours.end"]}><input type="time" className={cx("input", errors["office_hours.end"] && "input-error")} value={oh.end} onChange={(e) => setOh({ end: e.target.value })} /></Field>
            <Field label="Timezone" error={errors["office_hours.timezone"]}><Select value={oh.timezone} onChange={(tz) => setOh({ timezone: tz })} options={TIMEZONES.some((o) => o.value === oh.timezone) ? TIMEZONES : [{ value: oh.timezone, label: oh.timezone }, ...TIMEZONES]} invalid={!!errors["office_hours.timezone"]} disabled={!admin} aria-label="Timezone" searchPlaceholder="Search city or region…" /></Field>
            <div>
              <span className="label">Working days</span>
              <div className="flex flex-wrap gap-1">
                {DAYS.map((d, i) => (
                  <button type="button" key={d} aria-pressed={oh.days.includes(i)} onClick={() => setOh({ days: oh.days.includes(i) ? oh.days.filter((x) => x !== i) : [...oh.days, i].sort() })}
                    className={cx("rounded-lg px-3 py-2 text-xs font-semibold transition duration-200 active:scale-95", oh.days.includes(i) ? "bg-brand-600 text-white shadow-sm" : "bg-slate-100 text-slate-500 hover:bg-slate-200")}>{d}</button>
                ))}
              </div>
              {errors["office_hours.days"] && <p className="mt-1 text-xs text-rose-600">{errors["office_hours.days"]}</p>}
            </div>
          </fieldset>
        </Card>

        <Card title={<span className="flex items-center gap-2"><Music className="h-4 w-4" />Hold queue &amp; hold music</span>} className="lg:col-span-3">
          <HoldQueueBox cfg={cfg} setCfg={setCfg} errors={errors} setErrors={setErrors} admin={admin} />
        </Card>

        <Card title={<span className="flex items-center gap-2"><MessageSquareText className="h-4 w-4" />What callers hear (IVR messages)</span>} className="lg:col-span-3">
          <fieldset disabled={!admin} className="space-y-6">
            <p className="text-xs text-slate-500">Exotel reads these aloud on every call; changes apply from the next call after you save. Order: welcome → recording notice → language choice → greeting menu.</p>
            <div className="grid gap-4 lg:grid-cols-2">
              <Field label="Main language" hint="Every call starts in this language." error={errors["prompts.main_language"]}>
                <Select value={cfg.prompts.main_language} onChange={(v) => setCfg({ ...cfg, prompts: { ...cfg.prompts, main_language: v as CallLanguage } })} disabled={!admin} aria-label="Main language"
                  options={[{ value: "en", label: "English (0 = Hindi)" }, { value: "hi", label: "Hindi (0 = English)" }]} />
              </Field>
              <PromptBox k="language_option" cfg={cfg} setCfg={setCfg} errors={errors} setErrors={setErrors} />
            </div>
            {(cfg.prompts.main_language === "hi" ? (["hi", "en"] as const) : (["en", "hi"] as const)).map((lang) => (
              <div key={lang} className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
                <h3 className="text-sm font-semibold text-slate-800">{lang === "en" ? "English" : "Hindi"} messages {lang === cfg.prompts.main_language ? <Badge tone="green">main</Badge> : <span className="text-xs font-normal text-slate-500">· after the caller presses 0</span>}</h3>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  {/* the menu itself is written on the IVR Menu page (2026-12-05) */}
                  <p className="rounded-xl bg-brand-50/70 px-3 py-2 text-xs text-brand-900 lg:col-span-2">The menu (&quot;For GST, press 6…&quot;) is set on the <Link className="link" href="/ivr-menu">IVR Menu</Link> page: keys, what each does and what callers hear.</p>
                  {PROMPT_KEYS.filter((k) => k !== "greeting").map((k) => { const key = lang === "en" ? (`${k}_en` as const) : k; return <PromptBox key={key} k={key} cfg={cfg} setCfg={setCfg} errors={errors} setErrors={setErrors} />; })}
                </div>
              </div>
            ))}
          </fieldset>
        </Card>

        {can("audit:read") && (
          <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" />Audit history</span>} className="lg:col-span-3">
            <AuditTable rows={q.data.audit} />
          </Card>
        )}
      </div>
    </>
  );
}

function AuditTable({ rows }: { rows: AuditRow[] }) {
  const pg = usePagination(rows, { pageSize: 25 });
  if (!rows.length) return <p className="text-sm text-slate-500">No audit entries yet.</p>;
  return (
    <div className="table-bleed">
      <table className="table">
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
        <tbody key={`${pg.page}-${pg.pageSize}`}>{pg.rows.map((a, i) => (
          <tr key={a.id} {...enter(i)}><td className="whitespace-nowrap">{fmtDateTime(a.created_at)}</td><td>{a.actor_name}</td><td><Badge>{a.action}</Badge></td><td>{a.entity}</td>
            <td className="max-w-md truncate font-mono text-xs text-slate-500" title={JSON.stringify(a.details)}>{JSON.stringify(a.details)}</td></tr>))}
        </tbody>
      </table>
      <Pagination p={pg} noun="entries" />
    </div>
  );
}

/** Check that the server can sign in to Google and write to the recordings folder. */
function DriveTest() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try {
      const r = await apiFetch<{ folder: string }>("/api/drive/test", { body: {} });
      toast.success(`Google Drive connected: recordings go to "${r.folder}"`);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="mt-3"><Button size="sm" variant="secondary" loading={busy} onClick={check}>Check Google Drive</Button></div>;
}

/** Send a test WhatsApp through SendBuddy (to the admin's own mobile, or another number). */
function WhatsAppTest() {
  const toast = useToast();
  const [to, setTo] = useState(""), [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      const r = await apiFetch<{ to: string }>("/api/whatsapp/test", { body: to.trim() ? { to } : {} });
      toast.success(`Test message sent to ${r.to}`);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 flex gap-2">
      <input className="input" placeholder="Your mobile (blank = yours on Team)" value={to} maxLength={20} onChange={(e) => setTo(e.target.value)} aria-label="Test WhatsApp number" />
      <Button size="sm" variant="secondary" loading={busy} onClick={send}>Test</Button>
    </div>
  );
}

/** Hold queue (ring the CRM desk again with music instead of voicemail) and what callers hear while phones ring. */
function HoldQueueBox({ cfg, setCfg, errors, setErrors, admin }: {
  cfg: RoutingConfig; setCfg: (c: RoutingConfig) => void; admin: boolean;
  errors: Record<string, string>; setErrors: (f: (x: Record<string, string>) => Record<string, string>) => void;
}) {
  const h = cfg.hold_queue;
  const set = (p: Partial<typeof h>) => {
    setCfg({ ...cfg, hold_queue: { ...h, ...p } });
    setErrors((x) => ({ ...x, ...Object.fromEntries(Object.keys(p).map((k) => [`hold_queue.${k}`, ""])) }));
  };
  return (
    <fieldset disabled={!admin} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Hold queue" error={errors["hold_queue.enabled"]}
        hint={h.enabled ? "Nobody on the CRM desk free: the caller hears the On-hold message and music while the desk is rung again, in turn" : "Nobody on the CRM desk free: straight to voicemail"}>
        <Select value={h.enabled ? "on" : "off"} onChange={(v) => set({ enabled: v === "on" })} disabled={!admin} aria-label="Hold queue"
          options={[{ value: "on", label: "On: keep callers on hold" }, { value: "off", label: "Off: voicemail at once" }]} />
      </Field>
      <Field label="Longest hold (seconds)" error={errors["hold_queue.max_wait_sec"]} hint="30–600. Then voicemail and a callback reminder">
        <input type="number" inputMode="numeric" min={30} max={600} step={10} disabled={!admin || !h.enabled}
          className={cx("input", errors["hold_queue.max_wait_sec"] && "input-error")} value={Number.isNaN(h.max_wait_sec) ? "" : h.max_wait_sec}
          onChange={(e) => set({ max_wait_sec: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) })} />
      </Field>
      <Field label="Hold music" error={errors["hold_queue.music"]} hint="Plays to the caller while any phone rings (also outside the hold queue)">
        <Select value={h.music} onChange={(v) => set({ music: v as typeof h.music })} disabled={!admin} aria-label="Hold music"
          options={[{ value: "telecrm", label: "TeleCRM soft chime (recommended)" }, { value: "default", label: "Exotel hold music" }, { value: "ringtone", label: "Normal ringing tone" }, { value: "custom", label: "My own music file (link)" }]} />
        {h.music === "telecrm" && (
          // the same file Exotel plays to callers
          <audio controls preload="none" src="/api/exotel/hold-tone.wav" className="mt-2 h-8 w-full" aria-label="Listen to the TeleCRM hold tone" />
        )}
      </Field>
      {h.music === "custom" && (
        <Field label="Music file link" error={errors["hold_queue.music_url"]} hint="https link to a .wav (8 kHz, mono) or .mp3 file">
          <input type="url" className={cx("input", errors["hold_queue.music_url"] && "input-error")} maxLength={500} placeholder="https://…/hold-music.wav"
            value={h.music_url} onChange={(e) => set({ music_url: e.target.value })} />
        </Field>
      )}
    </fieldset>
  );
}

function PromptBox({ k, cfg, setCfg, errors, setErrors }: {
  k: PromptField; cfg: RoutingConfig; setCfg: (c: RoutingConfig) => void;
  errors: Record<string, string>; setErrors: (f: (x: Record<string, string>) => Record<string, string>) => void;
}) {
  const key = `prompts.${k}`;
  const value = cfg.prompts[k] ?? "";
  const base = baseOf(k);
  return (
    <Field label={PROMPT_LABELS[base]} error={errors[key]} hint={PROMPT_HINTS[base]}>
      <textarea className={cx("input", k === "language_option" ? "min-h-16" : "min-h-28", errors[key] && "input-error")} maxLength={PROMPT_LIMIT(k)} value={value}
        onChange={(e) => { setCfg({ ...cfg, prompts: { ...cfg.prompts, [k]: e.target.value } }); setErrors((x) => ({ ...x, [key]: "" })); }} />
      <span className="mt-1 flex justify-end"><CharCount value={value} max={PROMPT_LIMIT(k)} /></span>
      {base === "after_hours" && value.trim() && (
        // what callers hear today: follows the office hours above, also before saving
        <p className="mt-1 rounded-lg bg-brand-50/70 px-3 py-2 text-xs text-brand-900"><b>Callers hear:</b> {fillOfficeHours(value, cfg.office_hours, k.endsWith("_en") ? "en" : "hi")}</p>
      )}
    </Field>
  );
}
