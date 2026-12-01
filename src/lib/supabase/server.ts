import { createServerClient } from "@supabase/ssr";
import { createClient as createSbClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

/** Per-request client bound to the user's auth cookies (RLS applies). */
export async function createClient() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          /* called from a Server Component - proxy refreshes the session */
        }
      },
    },
  });
}

/**
 * Every database request gets a time limit (2026-12-01). Without one, a single request that never
 * got an answer left an Exotel step waiting for good: on a real transfer the caller heard silence
 * after the agent hung up and the call never moved on. Reads (GET/HEAD) that time out or fail on
 * the network are tried once more; writes are not (they may already have been applied).
 */
export const DB_TIMEOUT_MS = 8_000;
export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, base: typeof fetch = fetch): Promise<Response> {
  const once = () => {
    const limit = AbortSignal.timeout(DB_TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, limit]) : limit;
    return base(input, { ...init, signal });
  };
  const method = (init.method ?? "GET").toUpperCase();
  try {
    return await once();
  } catch (e) {
    if (init.signal?.aborted || !["GET", "HEAD"].includes(method)) throw e;
    console.warn("[db] read failed, retrying once:", (e as Error).name, (e as Error).message);
    return once();
  }
}

/** Service-role client. SERVER ONLY - used after backend role checks and for telephony webhooks. */
export function createAdminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createSbClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetchWithTimeout(input, init) },
  });
}
