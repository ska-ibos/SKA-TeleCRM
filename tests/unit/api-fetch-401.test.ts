import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "@/hooks/useApi";

const fail401 = () => vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: "invalid_credentials", message: "Incorrect username/email or password" } }), { status: 401 }));
const fakeWindow = (pathname: string) => ({ location: { pathname, href: `http://x${pathname}` } });

afterEach(() => vi.unstubAllGlobals());

describe("apiFetch on 401", () => {
  it("stays on the login page (wrong password) and throws the server message", async () => {
    const w = fakeWindow("/login");
    vi.stubGlobal("window", w);
    vi.stubGlobal("fetch", fail401());
    const err = (await apiFetch("/api/auth/login", { body: { identifier: "harsh", password: "x" } }).catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe("Incorrect username/email or password");
    expect(w.location.href).toBe("http://x/login"); // not reassigned, so no reload
  });
  it("sends other pages to sign-in when the session has expired", async () => {
    const w = fakeWindow("/dashboard");
    vi.stubGlobal("window", w);
    vi.stubGlobal("fetch", fail401());
    await expect(apiFetch("/api/calls")).rejects.toBeInstanceOf(ApiError);
    expect(w.location.href).toBe("/login");
  });
});
