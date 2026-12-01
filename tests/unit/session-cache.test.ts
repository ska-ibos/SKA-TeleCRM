import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }) }));
import { SESSION_TTL_MS, sessionKey } from "@/lib/auth/session";
import { SCOPE_TTL_MS } from "@/lib/services/access.service";

/** 2026-12-01 (speed): the sign-in check is cached per browser sign-in, never across people. */
describe("sign-in cache key", () => {
  const auth = (v: string) => [{ name: "sb-abc-auth-token.0", value: v }, { name: "sb-abc-auth-token.1", value: "tail" }];
  it("comes only from the Supabase auth cookies", () => {
    expect(sessionKey([{ name: "theme", value: "dark" }])).toBeNull();
    expect(sessionKey([...auth("A"), { name: "theme", value: "dark" }])).toBe(sessionKey(auth("A")));
  });
  it("differs per sign-in (another person, or a refreshed token)", () => {
    expect(sessionKey(auth("A"))).not.toBe(sessionKey(auth("B")));
    expect(sessionKey(auth("A"))).toMatch(/^[0-9a-f]{64}$/); // a hash, not the token
  });
  it("is short-lived", () => {
    expect(SESSION_TTL_MS).toBeLessThanOrEqual(60_000);
    expect(SCOPE_TTL_MS).toBeLessThanOrEqual(30_000);
  });
});
