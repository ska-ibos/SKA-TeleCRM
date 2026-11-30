import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import { callbackTransferSchema } from "@/lib/validations";
import type { Call, CallSession, CallTransfer, Department } from "@/types";
import { MON_11AM, at, setup } from "../helpers";

/** "Call back from colleague": transfer a live call by ringing the colleague, then the client (2026-11-27). */
type T = Awaited<ReturnType<typeof setup>>;
const later = (s: number) => new Date(MON_11AM.getTime() + s * 1000);
const gst = async (t: T) => (await t.store.list<Department>("departments", { eq: { ivr_key: 6 } }))[0];

/** Inbound call to the CRM desk, answered by Jinofer. */
async function answeredCall(t: T, ctx: (d: Date) => EngineCtx = t.ctx) {
  const s = await E.startInbound(ctx(MON_11AM), { from: t.phone });
  await E.handleInput(ctx(MON_11AM), s.callId, "1");
  await E.handleDialResult(ctx(later(10)), s.callId, "answered");
  return s.callId;
}
const transfersOf = (t: T, callId: string) => t.store.list<CallTransfer>("call_transfers", { eq: { call_id: callId } });
const trailOf = async (t: T, callId: string) => (await t.store.list<CallSession>("call_sessions", { eq: { call_id: callId } }))[0].context.trail ?? [];

describe("call-back transfer", () => {
  it("rings the colleague, then the client; when the client answers the call is theirs and seeds the sticky agent", async () => {
    const t = await setup();
    const callId = await answeredCall(t);
    const dept = await gst(t);
    const before = (await t.store.get<Call>("calls", callId))!;
    const r = await E.callbackTransfer(t.ctx(later(60)), { callId, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id, departmentId: dept.id, result: "answered" });

    expect(r.transfer).toMatchObject({ status: "answered", to_member_id: t.member("Hiren").id, callback_call_id: r.callback.id });
    expect(r.callback).toMatchObject({ direction: "outbound", to_number: t.phone, initiated_by: t.member("Hiren").id, client_id: t.client.id, department_id: dept.id, status: "answered" });
    expect(r.callback.route_reason).toContain("Call-back transfer from Jinofer");
    const after = (await t.store.get<Call>("calls", callId))!;
    expect(after).toMatchObject({ answered_agent_id: t.member("Hiren").id, department_id: dept.id });
    expect(after.answered_at).toBe(before.answered_at); // Jinofer's talk time is kept
    const trail = await trailOf(t, callId);
    expect(trail.join("\n")).toMatch(/Call-back transfer Jinofer -> Hiren: ringing Hiren, then the client[\s\S]*Hiren reached the client \(sticky seeded\)/);

    // the client calls again and presses 6 (GST): Hiren is offered as the sticky agent
    await E.hangup(t.ctx(later(90)), callId);
    const s2 = await E.startInbound(t.ctx(at(MON_11AM, 1)), { from: t.phone });
    expect(await E.handleInput(t.ctx(at(MON_11AM, 1)), s2.callId, "6")).toMatchObject({ action: "gather_sticky", agent: { name: "Hiren" } });
  });

  it("the colleague or the client does not pick up: the call stays with the first agent", async () => {
    const t = await setup();
    const callId = await answeredCall(t);
    const r = await E.callbackTransfer(t.ctx(later(60)), { callId, fromMemberId: null, toMemberId: t.member("Hiren").id, result: "no_answer" });
    expect(r.transfer.status).toBe("no_answer");
    expect(r.callback).toMatchObject({ status: "no_answer" });
    expect(r.callback.ended_at).not.toBeNull();
    expect((await t.store.get<Call>("calls", callId))!.answered_agent_id).toBe(t.member("Jinofer").id);
    expect((await trailOf(t, callId)).at(-1)).toMatch(/Hiren could not reach the client \(no answer\) - call the client back yourself/);
    // a new transfer can be tried right away
    const again = await E.callbackTransfer(t.ctx(later(90)), { callId, fromMemberId: null, toMemberId: t.member("Komal").id, result: "answered" });
    expect(again.transfer.status).toBe("answered");
  });

  it("refuses unanswered calls, busy or same colleagues, and a second transfer while one is ringing", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId: s.callId, fromMemberId: null, toMemberId: t.member("Hiren").id })).rejects.toThrow(/Only a call that is with an agent can be transferred/); // still in the menu: nobody to transfer from

    const callId = await answeredCall(t);
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId, fromMemberId: null, toMemberId: t.member("Jinofer").id })).rejects.toThrow(/already with Jinofer/);
    await t.setStatus("Hiren", "busy");
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId, fromMemberId: null, toMemberId: t.member("Hiren").id })).rejects.toThrow(/Hiren is busy right now/);
    await t.setStatus("Hiren", "available");

    await E.callbackTransfer(t.ctx(MON_11AM), { callId, fromMemberId: null, toMemberId: t.member("Hiren").id }); // ringing, no outcome yet
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId, fromMemberId: null, toMemberId: t.member("Komal").id })).rejects.toThrow(/already in progress/);
    expect((await transfersOf(t, callId)).map((x) => x.status)).toEqual(["initiated"]);
  });

  it("works for an answered outbound call too (no IVR session)", async () => {
    const t = await setup();
    const out = await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Shruti").id, to: t.phone, result: "answered" });
    const r = await E.callbackTransfer(t.ctx(later(60)), { callId: out.id, fromMemberId: t.member("Shruti").id, toMemberId: t.member("Hiren").id, result: "answered" });
    expect(r.transfer.status).toBe("answered");
    expect((await t.store.get<Call>("calls", out.id))!.answered_agent_id).toBe(t.member("Hiren").id);
  });
});

describe("call-back transfer on Exotel", () => {
  const placed: string[] = [];
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async ({ agent, to }) => { placed.push(`${agent.full_name}->${to}`); return { providerCallId: `CA-cb-${placed.length}` }; },
  };

  it("settles from Exotel's status callbacks, once", async () => {
    const t = await setup();
    const ctx = (now: Date): EngineCtx => ({ store: t.store, provider: live, now });
    await t.store.update("team_members", t.member("Jinofer").id, { phone: "+919811100001" });
    await t.store.update("team_members", t.member("Hiren").id, { phone: "+919811100002" });
    const callId = await answeredCall(t, ctx);

    const r = await E.callbackTransfer(ctx(later(60)), { callId, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id });
    expect(r.transfer.status).toBe("initiated");
    expect(placed.at(-1)).toBe(`Hiren->${t.phone}`);

    await Flow.outboundStatus(ctx(later(80)), { CustomField: r.callback.id, EventType: "answered", Status: "in-progress" });
    expect((await transfersOf(t, callId))[0].status).toBe("answered");
    await Flow.outboundStatus(ctx(later(200)), { CustomField: r.callback.id, EventType: "terminal", Status: "completed", ConversationDuration: 100 });
    expect((await transfersOf(t, callId))[0].status).toBe("answered");
    expect((await trailOf(t, callId)).filter((x) => x.includes("reached the client"))).toHaveLength(1);
  });

  it("a colleague whose phone does not answer: the transfer closes as no answer", async () => {
    const t = await setup();
    const ctx = (now: Date): EngineCtx => ({ store: t.store, provider: live, now });
    await t.store.update("team_members", t.member("Jinofer").id, { phone: "+919811100001" });
    await t.store.update("team_members", t.member("Hiren").id, { phone: "+919811100002" });
    const callId = await answeredCall(t, ctx);
    const r = await E.callbackTransfer(ctx(later(60)), { callId, fromMemberId: null, toMemberId: t.member("Hiren").id });
    await Flow.outboundStatus(ctx(later(100)), { CustomField: r.callback.id, EventType: "terminal", Status: "no-answer" });
    expect((await transfersOf(t, callId))[0].status).toBe("no_answer");
  });

  it("needs the colleague's mobile number, and a provider error fails the transfer", async () => {
    const t = await setup();
    const ctx = (now: Date): EngineCtx => ({ store: t.store, provider: live, now });
    await t.store.update("team_members", t.member("Jinofer").id, { phone: "+919811100001" });
    const callId = await answeredCall(t, ctx);
    await expect(E.callbackTransfer(ctx(later(60)), { callId, fromMemberId: null, toMemberId: t.member("Komal").id })).rejects.toThrow(/mobile number for Komal/);

    await t.store.update("team_members", t.member("Hiren").id, { phone: "+919811100002" });
    const broken: TelephonyProvider = { ...live, placeOutbound: async () => { throw new Error("Trial: number not verified"); } };
    await expect(E.callbackTransfer({ store: t.store, provider: broken, now: later(60) }, { callId, fromMemberId: null, toMemberId: t.member("Hiren").id }))
      .rejects.toThrow(/not verified/);
    expect((await transfersOf(t, callId)).map((x) => x.status)).toEqual(["failed"]);
  });
});

describe("call-back transfer request validation", () => {
  const base = { call_id: "6f1c2a4e-8a52-4a8e-9a4b-2b7d6f0c1a11", to_member_id: "7a2d3b5f-9b63-4b9f-8b5c-3c8e7a1d2b22", idempotencyKey: "key-12345" };
  it("accepts a valid request and rejects bad ids, keys and results", () => {
    expect(callbackTransferSchema.safeParse(base).success).toBe(true);
    expect(callbackTransferSchema.safeParse({ ...base, department_id: null, result: "answered" }).success).toBe(true);
    expect(callbackTransferSchema.safeParse({ ...base, call_id: "123" }).success).toBe(false);
    expect(callbackTransferSchema.safeParse({ ...base, to_member_id: undefined }).success).toBe(false);
    expect(callbackTransferSchema.safeParse({ ...base, idempotencyKey: "short" }).success).toBe(false);
    expect(callbackTransferSchema.safeParse({ ...base, result: "maybe" }).success).toBe(false);
  });
});
