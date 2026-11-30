import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import { MemoryStore } from "@/lib/data/memory.store";
import { canCallbackTransfer, currentAgentId, isOngoing } from "@/lib/routing/transfer-rules";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, CallTransfer, Department, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/**
 * Transfer while the call is still going (2026-11-28). Exotel says nothing between connecting the
 * agent and the end of the call, so the call reads "connecting" with no answered_at the whole time.
 */
const PHONES: Record<string, string> = { Jinofer: "+919811100001", Hiren: "+919811100002" };

async function setupLive() {
  const store = new MemoryStore();
  await setPrompts(store);
  const placed: string[] = [];
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async ({ agent, to }) => { placed.push(`${agent.full_name}->${to}`); return { providerCallId: `CA-cb-${placed.length}` }; },
  };
  const team = await store.list<TeamMember>("team_members");
  const member = (n: string) => team.find((m) => m.full_name === n)!;
  for (const [n, phone] of Object.entries(PHONES)) await store.update("team_members", member(n).id, { phone });
  const client = await store.insert<{ id: string }>("clients", { name: "Tapovan Impex", status: "active" });
  await store.insert("client_phone_numbers", { client_id: client.id, phone: "+919909022001", label: "mobile", is_primary: true });
  const ctx = (now: Date): EngineCtx => ({ store, provider: live, now });
  const q = (CallSid: string, extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams => ({ CallSid, CallFrom: "09909022001", CallTo: "09513886363", ...extra });
  const callOf = async (s: string) => (await store.list<Call>("calls", { eq: { provider_call_id: s } }))[0];
  return { store, placed, member, ctx, q, callOf };
}

/** A real-shaped Exotel call: menu, key 1, CRM desk (Jinofer) rung and talking. */
async function liveCallWithDesk(t: Awaited<ReturnType<typeof setupLive>>, sid: string) {
  await Flow.start(t.ctx(MON_11AM), t.q(sid));
  await Flow.gather(t.ctx(MON_11AM), t.q(sid));
  await Flow.input(t.ctx(MON_11AM), t.q(sid, { digits: '"1"' }));
  await Flow.connect(t.ctx(MON_11AM), t.q(sid));
  return t.callOf(sid);
}

describe("transfer during a live Exotel call", () => {
  it("the call reads 'connecting' with no answer time while the agent talks, and can be transferred", async () => {
    const t = await setupLive();
    const call = await liveCallWithDesk(t, "CA-1");
    expect(call).toMatchObject({ status: "connecting", routed_agent_id: t.member("Jinofer").id });
    expect(call.answered_at ?? null).toBeNull();
    expect(isOngoing(call)).toBe(true);
    expect(canCallbackTransfer(call)).toBe(true);

    const gst = (await t.store.list<Department>("departments", { eq: { ivr_key: 6 } }))[0];
    const r = await E.callbackTransfer(t.ctx(at(MON_11AM, 0.02)), { callId: call.id, fromMemberId: null, toMemberId: t.member("Hiren").id, departmentId: gst.id });
    expect(r.transfer).toMatchObject({ status: "initiated", from_member_id: t.member("Jinofer").id });
    expect(t.placed).toEqual(["Hiren->+919909022001"]);

    // Hiren reaches the client while Exotel has not yet reported the first call's end
    await Flow.outboundStatus(t.ctx(at(MON_11AM, 0.03)), { CustomField: r.callback.id, EventType: "answered", Status: "in-progress" });
    expect((await t.store.list<CallTransfer>("call_transfers", { eq: { call_id: call.id } }))[0].status).toBe("answered");

    // the first call now ends; Exotel says Jinofer answered it, but the call stays with Hiren
    await Flow.end(t.ctx(at(MON_11AM, 0.04)), t.q("CA-1", { DialCallStatus: "completed", DialCallDuration: "90", DialWhomNumber: "09811100001" }));
    const ended = await t.callOf("CA-1");
    expect(ended).toMatchObject({ status: "completed", answered_agent_id: t.member("Hiren").id, department_id: gst.id });
    expect(ended.answered_at).not.toBeNull();

    // next call, key 6 (GST): Hiren is offered as the sticky agent
    await Flow.start(t.ctx(at(MON_11AM, 1)), t.q("CA-2"));
    await Flow.gather(t.ctx(at(MON_11AM, 1)), t.q("CA-2"));
    const s2 = await t.callOf("CA-2");
    expect(await E.handleInput(t.ctx(at(MON_11AM, 1)), s2.id, "6")).toMatchObject({ action: "gather_sticky", agent: { name: "Hiren" } });
  });

  it("refuses the agent already on the call, and a call still in the menu", async () => {
    const t = await setupLive();
    await Flow.start(t.ctx(MON_11AM), t.q("CA-9"));
    const inMenu = await t.callOf("CA-9");
    expect(canCallbackTransfer(inMenu)).toBe(false);
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId: inMenu.id, fromMemberId: null, toMemberId: t.member("Hiren").id })).rejects.toThrow(/Only a call that is with an agent can be transferred/);

    const call = await liveCallWithDesk(t, "CA-1");
    await expect(E.callbackTransfer(t.ctx(MON_11AM), { callId: call.id, fromMemberId: null, toMemberId: t.member("Jinofer").id })).rejects.toThrow(/already with Jinofer/);
  });

  it("an ended call that nobody answered cannot be transferred", async () => {
    const t = await setupLive();
    await liveCallWithDesk(t, "CA-1");
    await Flow.end(t.ctx(at(MON_11AM, 0.02)), t.q("CA-1", { DialCallStatus: "no-answer" }));
    const call = await t.callOf("CA-1");
    expect(call.ended_at).not.toBeNull();
    expect(isOngoing(call)).toBe(false);
  });

  it("an answered call that has ended can no longer be transferred (2026-11-30)", async () => {
    const t = await setupLive();
    await liveCallWithDesk(t, "CA-1");
    await Flow.end(t.ctx(at(MON_11AM, 0.05)), t.q("CA-1", { DialCallStatus: "completed", DialCallDuration: "90", DialWhomNumber: "09811100001" }));
    const call = await t.callOf("CA-1");
    expect(call).toMatchObject({ status: "completed" });
    expect(canCallbackTransfer(call)).toBe(false);
    await expect(E.callbackTransfer(t.ctx(at(MON_11AM, 0.06)), { callId: call.id, fromMemberId: null, toMemberId: t.member("Hiren").id }))
      .rejects.toThrow(/This call has ended, so it cannot be transferred/);
    expect(t.placed).toEqual([]);
  });
});

describe("transfer rules", () => {
  const base = { status: "connecting" as Call["status"], ended_at: null, answered_at: null, answered_agent_id: null, routed_agent_id: "a" };
  it("treats a call put through to an agent and not ended as ongoing", () => {
    expect(isOngoing(base)).toBe(true);
    expect(isOngoing({ ...base, status: "queued" })).toBe(true);
    expect(isOngoing({ ...base, status: "answered", answered_agent_id: "b" })).toBe(true);
  });
  it("is not ongoing in the menu, without an agent, or once ended", () => {
    expect(isOngoing({ ...base, status: "in_ivr" })).toBe(false);
    expect(isOngoing({ ...base, routed_agent_id: null })).toBe(false);
    expect(isOngoing({ ...base, ended_at: "2026-11-28T10:00:00Z" })).toBe(false);
  });
  it("allows a call-back transfer only while the call is live, never once ended or failed", () => {
    expect(canCallbackTransfer(base)).toBe(true);
    expect(canCallbackTransfer({ ...base, status: "answered", answered_at: "y", answered_agent_id: "b" })).toBe(true);
    expect(canCallbackTransfer({ ...base, status: "completed", ended_at: "x", answered_at: "y" })).toBe(false);
    expect(canCallbackTransfer({ ...base, status: "missed", ended_at: "x" })).toBe(false);
    expect(canCallbackTransfer({ ...base, status: "failed", answered_at: "y" })).toBe(false);
  });
  it("names the answered agent before the routed one", () => {
    expect(currentAgentId({ answered_agent_id: "b", routed_agent_id: "a" })).toBe("b");
    expect(currentAgentId({ answered_agent_id: null, routed_agent_id: "a" })).toBe("a");
    expect(currentAgentId({ answered_agent_id: null, routed_agent_id: null })).toBeNull();
  });
});
