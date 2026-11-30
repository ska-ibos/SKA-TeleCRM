/**
 * Browser alerts: short tones (Web Audio, no sound files) and desktop notifications.
 * Browser-only; every function is a safe no-op where audio or notifications are unavailable.
 * Browsers only play sound after the user has clicked on the page once (autoplay rule).
 */

type Tone = { hz: number; at: number; len: number };

function play(tones: Tone[], volume = 0.2) {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    for (const { hz, at, len } of tones) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = hz; o.connect(g); g.connect(ac.destination);
      const t = ac.currentTime + at;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.start(t); o.stop(t + len + 0.01);
    }
    const end = Math.max(...tones.map((x) => x.at + x.len));
    setTimeout(() => void ac.close(), (end + 0.3) * 1000);
  } catch { /* no audio */ }
}

/** Two short tones: a reminder fell due. */
export const chime = () => play([{ hz: 880, at: 0, len: 0.2 }, { hz: 660, at: 0.22, len: 0.2 }]);

/** One "ring-ring" burst (about 1.2 s). Repeat it every few seconds while a call rings. */
export const ringBurst = () => play([
  { hz: 988, at: 0, len: 0.12 }, { hz: 784, at: 0.14, len: 0.12 }, { hz: 988, at: 0.28, len: 0.12 }, { hz: 784, at: 0.42, len: 0.12 },
  { hz: 988, at: 0.75, len: 0.12 }, { hz: 784, at: 0.89, len: 0.12 }, { hz: 988, at: 1.03, len: 0.12 }, { hz: 784, at: 1.17, len: 0.12 },
], 0.25);

/** How often the ring burst repeats, and when it gives up (Exotel stops ringing an agent well before this). */
export const RING_EVERY_MS = 3_000;
export const RING_MAX_MS = 60_000;

/**
 * How long after a ring starts the pop-up still shows it. Exotel rings an agent for 30 s; after
 * that a "connecting" call is either being talked on (Exotel reports nothing until the end) or
 * was abandoned without an end report, and neither should keep saying "You are getting a call".
 */
export const RING_WINDOW_MS = 75_000;

type LiveCall = { id: string; status: string; direction: string; routed_agent_id?: string | null; started_at?: string; ringing_since?: string | null };
/** Inbound calls ringing for this agent right now (not dismissed, rung recently), oldest pop-up first. */
export function ringingFor<T extends LiveCall>(calls: T[] | null | undefined, memberId: string | null | undefined, dismissed: readonly string[] = [], now: number = Date.now()): T[] {
  if (!memberId) return [];
  const fresh = (c: T) => {
    const since = Date.parse(c.ringing_since ?? c.started_at ?? "");
    return !Number.isFinite(since) || now - since < RING_WINDOW_MS;
  };
  // "queued" = rung from the hold queue (everyone was busy), still a call ringing this agent
  return (calls ?? []).filter((c) => (c.status === "connecting" || c.status === "queued") && c.direction === "inbound" && c.routed_agent_id === memberId && !dismissed.includes(c.id) && fresh(c));
}

/**
 * Desktop notification, if the user allowed them. `onlyWhenAway`: skip it while the user is
 * looking at TeleCRM (the in-page pop-up is enough). Clicking it focuses the TeleCRM tab.
 */
export function notifyDesktop(title: string, opts: { body?: string; tag?: string; onlyWhenAway?: boolean; requireInteraction?: boolean } = {}) {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return null;
    if (opts.onlyWhenAway && !document.hidden && document.hasFocus()) return null;
    const n = new Notification(title, { body: opts.body, tag: opts.tag, requireInteraction: opts.requireInteraction });
    n.onclick = () => { window.focus(); n.close(); };
    return n;
  } catch { return null; }
}
