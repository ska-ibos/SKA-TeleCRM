import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
import { DB_TIMEOUT_MS, fetchWithTimeout } from "@/lib/supabase/server";

/** 2026-12-01: a database request that never answered left an Exotel step (and the caller) waiting. */
describe("database requests have a time limit", () => {
  it("every request carries a signal that aborts after the limit", async () => {
    let seen: AbortSignal | undefined;
    const base = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => { seen = init?.signal ?? undefined; return new Response("ok"); });
    await fetchWithTimeout("https://db.example/rest/v1/tc_calls", {}, base as unknown as typeof fetch);
    expect(seen).toBeInstanceOf(AbortSignal);
    expect(DB_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("a read that fails is tried once more; a write is not", async () => {
    let n = 0;
    const flaky = vi.fn(async () => { if (n++ === 0) throw new DOMException("timed out", "TimeoutError"); return new Response("ok"); });
    expect(await (await fetchWithTimeout("https://db.example/x", { method: "GET" }, flaky as unknown as typeof fetch)).text()).toBe("ok");
    expect(flaky).toHaveBeenCalledTimes(2);

    const failing = vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); });
    await expect(fetchWithTimeout("https://db.example/x", { method: "PATCH" }, failing as unknown as typeof fetch)).rejects.toThrow(/timed out/);
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("a request the caller cancelled is not retried", async () => {
    const ctl = new AbortController(); ctl.abort();
    const base = vi.fn(async () => { throw new DOMException("aborted", "AbortError"); });
    await expect(fetchWithTimeout("https://db.example/x", { signal: ctl.signal }, base as unknown as typeof fetch)).rejects.toThrow();
    expect(base).toHaveBeenCalledTimes(1);
  });
});
