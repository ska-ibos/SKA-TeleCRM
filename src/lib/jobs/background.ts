/**
 * Background jobs inside the TeleCRM server (2026-11-27): copy new call recordings to Google
 * Drive and transcribe them, without an outside scheduler. Started once by src/instrumentation.ts
 * when the Node.js server starts (`npm start` / `npm run dev` on the office PC).
 *
 * - every BACKGROUND_JOBS_MINUTES (default 3) minutes, first run 30 s after start;
 * - plus one extra run ~90 s after a call's recording link is saved (Exotel needs a moment to
 *   finish the file), see runSoon();
 * - runs never overlap; each part (Drive copy, transcripts) is skipped when not configured;
 * - first, open Exotel calls older than 2 minutes are checked with Exotel and closed if they have
 *   ended (2026-11-30, stale-calls.service.ts): a call whose end was never reported no longer
 *   rings in the pop-up, and a caller who hung up gets the missed-call reminder;
 * - then due reminders are sent on WhatsApp when SendBuddy is set up (2026-11-30), so the office
 *   PC needs no outside scheduler for them either (a reminder goes out within one run of falling due).
 *
 * Off on Vercel (functions do not keep timers running; use the cron routes there) and when
 * BACKGROUND_JOBS=off. Nothing here throws: failures are logged and retried on the next run.
 */
import { getStore } from "../data/store";
import { archiveRecordings, transcribeRecordings } from "../services/recording.service";
import { driveEnabled } from "../storage/google-drive";
import { transcriptsEnabled } from "../transcription/groq";
import { getProvider } from "../telephony/provider.factory";
import { closeEndedCalls } from "../services/stale-calls.service";
import { dispatchDueReminders } from "../services/reminder-dispatch.service";
import { whatsappEnabled } from "../notify/whatsapp";
import { voiceMode } from "../voice/voice.service";

type State = { started: boolean; running: boolean; timer: ReturnType<typeof setInterval> | null; soon: ReturnType<typeof setTimeout> | null; lastRun: string | null };
// kept on globalThis so a dev-server reload does not start a second loop
const g = globalThis as unknown as { __telecrmJobs?: State };
const state = (): State => (g.__telecrmJobs ??= { started: false, running: false, timer: null, soon: null, lastRun: null });

/** Whether this process should run background jobs, and how often (minutes). */
export function jobSettings(env: Record<string, string | undefined> = process.env): { on: boolean; minutes: number; why?: string } {
  if (env.VERCEL) return { on: false, minutes: 0, why: "Vercel: use the cron routes" };
  if (env.NODE_ENV === "test" || env.VITEST) return { on: false, minutes: 0, why: "tests" };
  if (env.BACKGROUND_JOBS?.trim().toLowerCase() === "off") return { on: false, minutes: 0, why: "BACKGROUND_JOBS=off" };
  const raw = Number(env.BACKGROUND_JOBS_MINUTES ?? 3);
  const minutes = Number.isFinite(raw) ? Math.min(60, Math.max(1, Math.round(raw))) : 3;
  return { on: true, minutes };
}

/** One run: Drive copy, then transcripts. Returns what happened (for logs and tests). */
export async function runJobsOnce(deps: {
  archive?: () => Promise<unknown>; transcribe?: () => Promise<unknown>; drive?: boolean; transcripts?: boolean;
  closeCalls?: () => Promise<unknown>; whatsapp?: boolean; sendReminders?: () => Promise<unknown>;
  voice?: boolean; warmVoice?: () => Promise<unknown>;
} = {}) {
  const s = state();
  if (s.running) return { skipped: "already running" };
  s.running = true;
  try {
    const out: Record<string, unknown> = {};
    out.calls = await (deps.closeCalls ?? closeStaleExotelCalls)().catch((e: Error) => ({ error: e.message }));
    if (deps.whatsapp ?? whatsappEnabled()) {
      out.reminders = await (deps.sendReminders ?? (async () => dispatchDueReminders(await getStore())))().catch((e: Error) => ({ error: e.message }));
    }
    // natural voice: prepare the clips of the usual IVR sentences (2026-12-02)
    if (deps.voice ?? voiceMode() !== "off") {
      out.voice = await (deps.warmVoice ?? (async () => (await import("../voice/voice-warm")).warmVoice(await getStore())))().catch((e: Error) => ({ error: e.message }));
    }
    if (deps.drive ?? driveEnabled()) {
      out.recordings = await (deps.archive ?? (async () => archiveRecordings(await getStore(), { limit: 10 })))().catch((e: Error) => ({ error: e.message }));
    }
    if (deps.transcripts ?? transcriptsEnabled()) {
      out.transcripts = await (deps.transcribe ?? (async () => transcribeRecordings(await getStore(), { limit: 3 })))().catch((e: Error) => ({ error: e.message }));
    }
    s.lastRun = new Date().toISOString();
    return out;
  } finally {
    s.running = false;
  }
}

/** Open Exotel calls whose end was never reported: ask Exotel and close the ended ones. */
async function closeStaleExotelCalls() {
  const provider = getProvider();
  if (provider.isSimulation || !provider.isConfigured()) return { skipped: "not on Exotel" };
  return closeEndedCalls({ store: await getStore(), provider, now: new Date() });
}

/** Log only runs that did something or failed, so the server window stays readable. */
export function logRun(out: Record<string, unknown>) {
  const busy = Object.values(out).some((v) => {
    const r = v as Record<string, unknown> | undefined;
    return r && (r.error || r.errors || Number(r.archived) > 0 || Number(r.failed) > 0 || Number(r.done) > 0 || Number(r.closed) > 0 || Number(r.sent) > 0 || Number(r.made) > 0);
  });
  if (busy) console.log("[jobs]", JSON.stringify(out));
}

const tick = () => { void runJobsOnce().then(logRun).catch((e) => console.error("[jobs]", (e as Error).message)); };

/** Start the loop (once per process). */
export function startBackgroundJobs(env: Record<string, string | undefined> = process.env) {
  const s = state();
  const cfg = jobSettings(env);
  if (s.started || !cfg.on) return { started: s.started, ...cfg };
  s.started = true;
  s.timer = setInterval(tick, cfg.minutes * 60_000);
  s.timer.unref?.();
  const first = setTimeout(tick, 30_000);
  first.unref?.();
  console.log(`[jobs] background jobs on: Drive copy + transcripts every ${cfg.minutes} min`);
  return { started: true, ...cfg };
}

/** Run once more shortly (e.g. a call just ended and its recording will be ready soon). No-op when the loop is not running. */
export function runSoon(delayMs = 90_000) {
  const s = state();
  if (!s.started || s.soon) return false;
  s.soon = setTimeout(() => { s.soon = null; tick(); }, delayMs);
  s.soon.unref?.();
  return true;
}

export const jobState = () => ({ ...state(), timer: undefined, soon: undefined });
