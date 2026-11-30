import { afterEach, describe, expect, it, vi } from "vitest";
import { ExotelProvider } from "@/lib/telephony/exotel.provider";
import type { TeamMember } from "@/types";

/**
 * What TeleCRM sends to Exotel's Calls/connect. 2026-11-30: a client-first transfer was refused
 * live with "Invalid 'StatusCallbackEvents' specified"; calls into the flow must not ask for
 * the "answered" event.
 */
const ENV = {
  EXOTEL_ACCOUNT_SID: "acme1", EXOTEL_API_KEY: "key123", EXOTEL_API_TOKEN: "tok123",
  EXOTEL_SUBDOMAIN: "api.exotel.com", EXOTEL_OPERATIONS_NUMBER: "09513886363",
  EXOTEL_FLOW_ID: "1374245", APP_BASE_URL: "https://ska-telecrm.vercel.app", TELEPHONY_WEBHOOK_SECRET: "hook-secret-123",
};
const agent = { id: "a1", full_name: "Drashti", phone: "+919811100002" } as TeamMember;

function capture() {
  const sent: { url: string; body: URLSearchParams }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: new URLSearchParams(String(init.body)) });
    return new Response(JSON.stringify({ Call: { Sid: "CA-123" } }), { status: 200 });
  }));
  return sent;
}

describe("ExotelProvider.placeOutbound", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const env = () => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); };

  it("client first: calls the client into the flow, without StatusCallbackEvents", async () => {
    env();
    const sent = capture();
    expect(await new ExotelProvider().placeOutbound({ callId: "c1", agent, to: "+919909022001", clientFirst: true })).toEqual({ providerCallId: "CA-123" });
    const b = sent[0].body;
    expect(sent[0].url).toBe("https://api.exotel.com/v1/Accounts/acme1/Calls/connect.json");
    expect(b.get("From")).toBe("+919909022001");
    expect(b.get("To")).toBeNull();
    expect(b.get("Url")).toBe("http://my.exotel.com/acme1/exoml/start_voice/1374245");
    expect(b.get("CustomField")).toBe("c1");
    expect(b.get("StatusCallback")).toContain("/api/exotel/status");
    expect([...b.keys()].some((k) => k.startsWith("StatusCallbackEvents"))).toBe(false);
  });

  it("agent first (Call now, old transfers): agent then client, with answered + terminal events", async () => {
    env();
    const sent = capture();
    await new ExotelProvider().placeOutbound({ callId: "c2", agent, to: "+919909022001" });
    const b = sent[0].body;
    expect(b.get("From")).toBe("+919811100002");
    expect(b.get("To")).toBe("+919909022001");
    expect(b.get("Url")).toBeNull();
    expect(b.get("StatusCallbackEvents[0]")).toBe("terminal");
    expect(b.get("StatusCallbackEvents[1]")).toBe("answered");
  });
});
