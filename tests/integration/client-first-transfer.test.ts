import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import { MemoryStore } from "@/lib/data/memory.store";
import { exotelFlowId } from "@/lib/telephony/exotel.provider";
import type { OutboundRequest, TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, CallTransfer, Reminder, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/**
 * Client-first transfers (2026-11-30): Exotel rings the client, runs the call flow, the client
 * hears "connecting you to <colleague>", then the colleague rings. No real network.
 */
const PHONES: Record<string, string> = { Jinofer: "+919811100001", Hiren: "+919811100002" };

async function setupLive(opts: { clientFirst?: boolean; mainEnglish?: boolean } = {}) {
  const store = new MemoryStore();
  await setPrompts(store, opts.mainEnglish ? { main_language: "en" } : {});
  const placed: OutboundRequest[] = [];
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async (r) => { placed.push(r); return { providerCallId: `CA-cb-${placed.length}` }; },
    clientFirstTransfers: () => opts.clientFirst ?? true,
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

/** Client on the CRM desk (Jinofer), who hands the call to Hiren. */
async function handOver(t: Awaited<ReturnType<typeof setupLive>>) {
  await Flow.start(t.ctx(MON_11AM), t.q("CA-1"));
  await Flow.gather(t.ctx(MON_11AM), t.q("CA-1"));
  await Flow.input(t.ctx(MON_11AM), t.q("CA-1", { digits: '"1"' }));
  await Flow.connect(t.ctx(MON_11AM), t.q("CA-1"));
  const call = await t.callOf("CA-1");
  const r = await E.callbackTransfer(t.ctx(at(MON_11AM, 0.02)), { callId: call.id, fromMemberId: null, toMemberId: t.member("Hiren").id });
  return { call, ...r };
}
const leg = (sid: string, extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams => ({ CallSid: sid, CallFrom: "09909022001", CallTo: "09513886363", ...extra });

describe("client-first transfer", () => {
  it("places the call to the client with the flow, says 'connecting you to Hiren', rings Hiren, and hands the call over", async () => {
    const t = await setupLive();
    const { call, transfer, callback } = await handOver(t);
    expect(t.placed).toHaveLength(1);
    expect(t.placed[0]).toMatchObject({ clientFirst: true, to: "+919909022001", agent: { full_name: "Hiren" } });
    expect(E.isClientFirstLeg(callback)).toBe(true);
    expect(callback.route_reason).toContain('the client hears "connecting you to Hiren"');

    // the client picks up: Exotel's "answered" status is the client, not Hiren
    const now = at(MON_11AM, 0.03);
    await Flow.outboundStatus(t.ctx(now), { CustomField: callback.id, CallSid: "CA-cb-1", EventType: "answered", Status: "in-progress" });
    expect((await t.store.get<CallTransfer>("call_transfers", transfer.id))!.status).toBe("initiated");

    // the flow runs for the outbound call
    expect((await Flow.start(t.ctx(now), leg("CA-cb-1"))).select).toBe("dial");
    expect(await Flow.prompt(t.ctx(now), leg("CA-cb-1"))).toBe("Namaste, Single Key Advisory se. Aapko Hiren se joda ja raha hai. Kripya line par bane rahiye.");
    const c = await Flow.connect(t.ctx(now), leg("CA-cb-1"));
    expect(c.destination.numbers).toEqual(["+919811100002"]);
    expect(c.record).toBe(true);
    expect(c.music_on_hold).toBeDefined();
    expect((await t.callOf("CA-1")).id).toBe(call.id); // no new inbound call was registered for the leg
    expect(await t.store.list<Call>("calls")).toHaveLength(2);

    // Hiren talks to the client for 2 minutes
    await Flow.end(t.ctx(at(MON_11AM, 0.1)), leg("CA-cb-1", { DialCallStatus: "completed", DialCallDuration: "120", DialWhomNumber: "09811100002", RecordingUrl: "https://recordings.exotel.com/x.mp3" }));
    expect((await t.store.get<CallTransfer>("call_transfers", transfer.id))!.status).toBe("answered");
    const done = (await t.store.get<Call>("calls", callback.id))!;
    expect(done).toMatchObject({ status: "completed", answered_agent_id: t.member("Hiren").id });
    expect(done.duration_sec).toBeGreaterThan(100);
    expect((await t.store.list<{ call_id: string }>("recordings", { eq: { call_id: callback.id } }))).toHaveLength(1);

    // the terminal status callback afterwards changes nothing
    await Flow.outboundStatus(t.ctx(at(MON_11AM, 0.11)), { CustomField: callback.id, CallSid: "CA-cb-1", EventType: "terminal", Status: "completed", ConversationDuration: 140 });
    expect((await t.store.get<Call>("calls", callback.id))!.status).toBe("completed");
  });

  it("Hiren does not pick up: the client hears sorry, the transfer is not answered, and Hiren gets a callback reminder", async () => {
    const t = await setupLive({ mainEnglish: true });
    const { transfer, callback } = await handOver(t);
    const now = at(MON_11AM, 0.03);
    await Flow.start(t.ctx(now), leg("CA-cb-1"));
    expect(await Flow.prompt(t.ctx(now), leg("CA-cb-1"))).toBe("Hello from Single Key Advisory. We are connecting you to Hiren. Please stay on the line.");
    await Flow.connect(t.ctx(now), leg("CA-cb-1"));
    // Exotel re-fetches after the failed ring; the same number makes it stop
    const again = await Flow.connect(t.ctx(at(MON_11AM, 0.04)), leg("CA-cb-1", { DialCallStatus: "no-answer", DialWhomNumber: "09811100002" }));
    expect(again.destination.numbers).toEqual(["+919811100002"]);
    expect((await t.store.get<CallTransfer>("call_transfers", transfer.id))!.status).toBe("no_answer");
    // "nobody answers" branch: Greeting, then the voicemail passthru
    expect(await Flow.prompt(t.ctx(at(MON_11AM, 0.04)), leg("CA-cb-1"))).toBe("Sorry, Hiren could not take the call right now. We will call you back shortly. Thank you.");
    await Flow.voicemail(t.ctx(at(MON_11AM, 0.05)), leg("CA-cb-1"));
    expect((await t.store.get<Call>("calls", callback.id))!).toMatchObject({ status: "no_answer" });
    const reminders = await t.store.list<Reminder>("reminders", { eq: { call_id: callback.id } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ assigned_to: t.member("Hiren").id, status: "pending", source: "missed" });
    expect(reminders[0].title).toContain("+919909022001");
  });

  it("the client never picks up: the end status closes the transfer as not answered", async () => {
    const t = await setupLive();
    const { transfer, callback } = await handOver(t);
    await Flow.outboundStatus(t.ctx(at(MON_11AM, 0.05)), { CustomField: callback.id, CallSid: "CA-cb-1", EventType: "terminal", Status: "no-answer" });
    expect((await t.store.get<CallTransfer>("call_transfers", transfer.id))!.status).toBe("no_answer");
    expect((await t.store.get<Call>("calls", callback.id))!.ended_at).not.toBeNull();
  });

  it("without EXOTEL_FLOW_ID it keeps the old order (colleague first); the flow id must be digits", async () => {
    const t = await setupLive({ clientFirst: false });
    const { callback } = await handOver(t);
    expect(t.placed[0].clientFirst).toBe(false);
    expect(E.isClientFirstLeg(callback)).toBe(false);
    expect(callback.route_reason).toContain("Hiren rings first, then the client");
    expect(exotelFlowId({ EXOTEL_FLOW_ID: "1374245" })).toBe("1374245");
    expect(exotelFlowId({ EXOTEL_FLOW_ID: " 1374245 " })).toBe("1374245");
    expect(exotelFlowId({ EXOTEL_FLOW_ID: "abc" })).toBeNull();
    expect(exotelFlowId({ EXOTEL_FLOW_ID: "https://my.exotel.com/x" })).toBeNull();
    expect(exotelFlowId({})).toBeNull();
  });
});
