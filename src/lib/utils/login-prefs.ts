/**
 * Login-page helpers. Only the username is ever remembered, never the password.
 * Browser storage can be missing or throw (private windows, blocked site data), so every
 * access is wrapped and the page works without it.
 */
export const REMEMBER_KEY = "tc-login-username";
/** Same shape the login form accepts (`loginSchema`): an email or an SKA OS username. */
const USERNAME_RE = /^[A-Za-z0-9._]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const greetingFor = (hour: number) =>
  !Number.isFinite(hour) || hour < 0 || hour > 23 ? "Welcome back" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

/** A stored value is only used if it still looks like a username or email (max 254 chars). */
export function cleanRemembered(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > 254) return null;
  return USERNAME_RE.test(v) || EMAIL_RE.test(v) ? v : null;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const defaultStore = (): Store | null => {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
};

export function loadRememberedUsername(store: Store | null = defaultStore()): string | null {
  try { return cleanRemembered(store?.getItem(REMEMBER_KEY)); } catch { return null; }
}

/** Saves the username when `remember` is on (and it is valid); otherwise forgets it. */
export function saveRememberedUsername(identifier: string, remember: boolean, store: Store | null = defaultStore()): void {
  try {
    const v = cleanRemembered(identifier);
    if (remember && v) store?.setItem(REMEMBER_KEY, v);
    else store?.removeItem(REMEMBER_KEY);
  } catch { /* storage unavailable: nothing to remember */ }
}

