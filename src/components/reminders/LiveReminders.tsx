"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlarmClock, BellRing, Minus, PhoneOutgoing, X } from "lucide-react";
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
      {alerts.length > 0 && <DueDeck alerts={alerts} dismiss={dismiss} dismissAll={() => setAlerts([])} />}
    </LiveCtx.Provider>
  );
}

const MINI_KEY = "tc-due-deck-minimised";

/**
 * Due callbacks as one compact deck (2026-11-28; it used to be up to three full cards that
 * covered the page). The top card shows the oldest due callback with "Call now"; the others
 * peek out underneath. It can be minimised to a small pill, which a new alert re-opens. On the
 * dashboard (which lists the callbacks) it starts as the pill.
 */
function DueDeck({ alerts, dismiss, dismissAll }: { alerts: ReminderRow[]; dismiss: (id: string) => void; dismissAll: () => void }) {
  const [mini, setMini] = useState(false);
  const count = alerts.length;
  const lastCount = useRef(count);
  const onDashboard = usePathname() === "/dashboard";
  // the dashboard lists every callback already, so the deck starts small there
  useEffect(() => { try { setMini(onDashboard || sessionStorage.getItem(MINI_KEY) === "1"); } catch { setMini(onDashboard); } }, [onDashboard]);
  // a newly due callback opens the deck again
  useEffect(() => { if (count > lastCount.current) setMini(false); lastCount.current = count; }, [count]);
  const minimise = (v: boolean) => { setMini(v); try { sessionStorage.setItem(MINI_KEY, v ? "1" : "0"); } catch { /* ignore */ } };
  const top = alerts[0];
  const behind = Math.min(count - 1, 2);

  if (mini) {
    return (
      <button type="button" onClick={() => minimise(false)} aria-label={`Show ${count} due ${count === 1 ? "callback" : "callbacks"}`}
        className="pop-in fixed bottom-4 left-4 z-40 inline-flex items-center gap-2 rounded-full bg-rose-600 py-2 pl-2 pr-4 text-sm font-semibold text-white shadow-lift transition duration-200 ease-soft hover:-translate-y-0.5 hover:bg-rose-700 lg:left-68">
        <span className="relative grid h-7 w-7 place-items-center rounded-full bg-white/20">
          <span className="ping-dot absolute inset-0 rounded-full bg-white/30" />
          <AlarmClock className="relative h-4 w-4" />
        </span>
        {count} {count === 1 ? "callback" : "callbacks"} due
      </button>
    );
  }
  return (
    <div className="fixed bottom-4 left-4 z-40 w-[min(21rem,calc(100vw-2rem))] lg:left-68" role="region" aria-label="Due callbacks" style={{ paddingBottom: behind * 6 }}>
      <div className="relative">
        {/* the cards waiting behind, peeking out below */}
        {Array.from({ length: behind }, (_, i) => (
          <div key={i} aria-hidden className="absolute inset-x-0 rounded-2xl border border-rose-100 bg-white shadow-card transition-all duration-300 ease-soft"
            style={{ top: 6 * (i + 1), bottom: -6 * (i + 1), marginInline: 8 * (i + 1), zIndex: -1 - i, opacity: 1 - 0.25 * (i + 1) }} />
        ))}
        <div key={top.id} role="alert" className="deck-in relative rounded-2xl border border-rose-200 bg-white p-3.5 shadow-lift">
          <div className="flex items-start gap-3">
            <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-100 text-rose-600">
              <AlarmClock className="animate-ring h-4 w-4 [animation-iteration-count:2]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-600">Callback due{count > 1 && <span className="ml-1 text-slate-400">· 1 of {count}</span>}</p>
              <p className="truncate text-sm font-semibold text-slate-900">{top.title}</p>
              <p className="truncate text-xs text-slate-500">{fmtDateTime(top.due_at)}{top.client_name ? ` · ${top.client_name}` : ""}</p>
            </div>
            <div className="-mr-1 -mt-1 flex shrink-0">
              <button type="button" onClick={() => minimise(true)} aria-label="Minimise" title="Minimise" className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><Minus className="h-4 w-4" /></button>
              <button type="button" onClick={() => dismiss(top.id)} aria-label="Dismiss this one" title="Dismiss" className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <CallBackButton reminder={top} onPlaced={() => dismiss(top.id)} />
            <Link href="/reminders" onClick={() => dismiss(top.id)} className="link text-xs">Open</Link>
            {count > 1 && <button type="button" onClick={dismissAll} className="ml-auto text-xs font-medium text-slate-500 transition hover:text-slate-800">Dismiss all</button>}
          </div>
        </div>
      </div>
    </div>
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
