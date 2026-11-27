"use client";
import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlarmClock, BellRing, PhoneOutgoing, X } from "lucide-react";
import { apiFetch, useApi } from "@/hooks/useApi";
import { Button, useToast } from "@/components/common/ui";
import { useUser } from "@/components/layout/UserContext";
import { fmtDateTime } from "@/lib/utils/date";
import { chime, notifyDesktop } from "@/lib/utils/alerts";
import type { Reminder } from "@/types";

export type ReminderRow = Reminder & { assigned_name: string | null; client_name: string | null };

/** How often pending reminders are re-read, and how often "is it due yet?" is checked. */
const POLL_MS = 20_000;
const TICK_MS = 15_000;
const ALERTED_KEY = "tc-alerted-reminders";

type Live = { pending: ReminderRow[]; overdue: number; now: number; reload: () => Promise<void> };
const LiveCtx = createContext<Live>({ pending: [], overdue: 0, now: 0, reload: async () => {} });
/** Pending reminders of the signed-in user (all pending ones for an admin without a team member), kept fresh. */
export const useLiveReminders = () => useContext(LiveCtx);

const readAlerted = (): Set<string> => {
  try { return new Set(JSON.parse(sessionStorage.getItem(ALERTED_KEY) ?? "[]") as string[]); } catch { return new Set(); }
};
const saveAlerted = (s: Set<string>) => {
  try { sessionStorage.setItem(ALERTED_KEY, JSON.stringify([...s].slice(-500))); } catch { /* private mode: alerts may repeat after reload */ }
};


/**
 * Live reminders for the whole app: polls pending reminders, and when one falls due shows an
 * alert (with "Call now"), plays a chime and, if allowed and the tab is hidden, a desktop
 * notification. Each reminder alerts once per browser session.
 */
export function LiveRemindersProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const q = useApi<ReminderRow[]>(`/api/reminders?status=pending${user.memberId ? "&mine=1" : ""}`, POLL_MS);
  const [now, setNow] = useState(0);
  const [alerts, setAlerts] = useState<ReminderRow[]>([]);
  const alerted = useRef<Set<string> | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    const onFocus = () => { setNow(Date.now()); void q.reload(); };
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = useMemo(() => q.data ?? [], [q.data]);
  const overdue = now ? pending.filter((r) => new Date(r.due_at).getTime() <= now).length : 0;

  // raise an alert for every reminder that is due and has not alerted yet
  useEffect(() => {
    if (!now || !q.data) return;
    alerted.current ??= readAlerted();
    const seen = alerted.current;
    const due = q.data.filter((r) => new Date(r.due_at).getTime() <= now && !seen.has(r.id));
    if (!due.length) return;
    due.forEach((r) => seen.add(r.id));
    saveAlerted(seen);
    setAlerts((a) => [...due, ...a.filter((x) => !due.some((d) => d.id === x.id))]);
    chime();
    notifyDesktop(due.length === 1 ? `Callback due: ${due[0].title}` : `${due.length} callbacks due`, {
      body: due[0].client_name ? `Client: ${due[0].client_name}` : "Open TeleCRM to call back", tag: "tc-reminders", onlyWhenAway: true,
    });
  }, [now, q.data]);

  // drop alerts for reminders that were closed (by hand, by a callback, or elsewhere)
  useEffect(() => {
    if (q.data) setAlerts((a) => a.filter((x) => q.data!.some((r) => r.id === x.id)));
  }, [q.data]);

  const value = useMemo<Live>(() => ({ pending, overdue, now, reload: q.reload }), [pending, overdue, now, q.reload]);
  const dismiss = (id: string) => setAlerts((a) => a.filter((x) => x.id !== id));

  return (
    <LiveCtx.Provider value={value}>
      {children}
      {alerts.length > 0 && (
        <div className="fixed bottom-4 left-4 z-40 w-[min(22rem,calc(100vw-2rem))] space-y-2 lg:left-68" role="region" aria-label="Due reminders">
          {alerts.slice(0, 3).map((r) => (
            <div key={r.id} role="alert" className="slide-in-right rounded-2xl border border-rose-200 bg-white p-4 shadow-lift">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-100 text-rose-600"><AlarmClock className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-rose-600">Callback due</p>
                  <p className="truncate font-semibold text-slate-900">{r.title}</p>
                  <p className="truncate text-xs text-slate-500">{fmtDateTime(r.due_at)}{r.client_name ? ` · ${r.client_name}` : ""}</p>
                </div>
                <button type="button" onClick={() => dismiss(r.id)} aria-label="Dismiss" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <CallBackButton reminder={r} onPlaced={() => dismiss(r.id)} />
                <Link href="/reminders" onClick={() => dismiss(r.id)} className="link text-xs">Open reminders</Link>
              </div>
            </div>
          ))}
          {alerts.length > 3 && <Link href="/reminders" onClick={() => setAlerts([])} className="block rounded-xl bg-rose-600 px-4 py-2 text-center text-sm font-semibold text-white">+{alerts.length - 3} more due: open reminders</Link>}
        </div>
      )}
    </LiveCtx.Provider>
  );
}

/**
 * "Call now": Exotel rings the agent's own mobile, then the client. The reminder closes by
 * itself when the client answers. In simulation mode the call is simulated as answered.
 */
export function CallBackButton({ reminder, onPlaced, size = "sm" }: { reminder: Pick<Reminder, "id" | "status">; onPlaced?: () => void; size?: "sm" | "md" }) {
  const { user, can } = useUser();
  const toast = useToast();
  const { reload } = useLiveReminders();
  const [busy, setBusy] = useState(false);
  if (reminder.status !== "pending" || !can("calls:outbound")) return null;
  const blocked = !user.memberId ? "Your login is not linked to a team member" : null;
  async function call() {
    setBusy(true);
    try {
      const r = await apiFetch<{ to: string }>(`/api/reminders/${reminder.id}/call`, {
        method: "POST", body: { idempotencyKey: crypto.randomUUID(), ...(!user.liveTelephony && { result: "answered" }) },
      });
      toast.success(user.liveTelephony
        ? `Ringing your mobile now. Pick up, and Exotel then calls ${r.to}. The reminder closes when the client answers.`
        : `Simulated call to ${r.to}: answered, reminder done.`);
      onPlaced?.();
      await reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <span title={blocked ?? undefined}>
      <Button size={size} loading={busy} disabled={!!blocked} onClick={call}><PhoneOutgoing className="h-3.5 w-3.5" />Call now</Button>
    </span>
  );
}

/**
 * Asks the browser for desktop notifications (must be triggered by a click). They are used for
 * incoming calls and due reminders. `compact`: icon-only button for the top bar.
 */
export function DesktopAlertsToggle({ compact = false }: { compact?: boolean }) {
  const [perm, setPerm] = useState<NotificationPermission | "unsupported" | null>(null);
  useEffect(() => { setPerm("Notification" in window ? Notification.permission : "unsupported"); }, []);
  if (!perm || perm === "unsupported" || perm === "granted") return null;
  if (perm === "denied") return compact ? null : <span className="text-xs text-slate-500">Desktop alerts are blocked in this browser</span>;
  const ask = async () => {
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p === "granted") notifyDesktop("Desktop alerts are on", { body: "You'll be told here when a call comes in or a callback falls due." });
  };
  return compact
    ? <Button size="sm" variant="ghost" onClick={ask} title="Get a desktop alert when a call comes in or a callback falls due"><BellRing className="h-4 w-4" /><span className="hidden lg:inline">Enable alerts</span></Button>
    : <Button size="sm" variant="ghost" onClick={ask}>Enable desktop alerts</Button>;
}
