import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import { MemoryStore } from "@/lib/data/memory.store";
import type { TelephonyProvider } from "@/lib/telephony/provider.interface";
import type { EngineCtx } from "@/lib/routing/routing.engine";
import type { Call, CallTransfer, Reminder, TeamMember } from "@/types";
import { at, MON_11AM, setPrompts } from "../helpers";

/**
 * Same-call transfer (2026-11-30): the agent clicks Transfer and hangs up; the caller stays on
 * the same call (the flow's Greeting + Connect after the "end" Passthru) and the colleague rings.
 */
const PHONES: Record<string, string> = { Jinofer: "+919811100001", Hiren: "+919811100002", Komal: "+919811100003" };

async function setupLive() {
  const store = new MemoryStore();
  await setPrompts(store, { main_language: "en" });
  const placed: string[] = [];
  const live: TelephonyProvider = {
    name: "exotel", isSimulation: false, isConfigured: () => true,
    dialAgent: async () => ({ providerRef: null }), transfer: async () => ({ providerRef: null }),
    placeOutbound: async ({ agent, to }) => { placed.push(`${agent.full_name}->${to}`); return { providerCallId: "CA-out" }; },
    sameCallTransfers: () => true,
  };
  const team = await store.list<TeamMember>("team_members");
  const member = (n: string) => team.find((m) => m.full_name === n)!;
  for (const [n, phone] of Object.entries(PHONES)) await store.update("team_members", member(n).id, { phone });
  const ctx = (now: Date): EngineCtx => ({ store, provider: live, now });
  const q = (extra: Partial<Flow.ExotelParams> = {}): Flow.ExotelParams => ({ CallSid: "CA-1", CallFrom: "09909022001", CallTo: "09513886363", ...extra });
  const call = async () => (await store.list<Call>("calls", { eq: { provider_call_id: "CA-1" } }))[0];
  /** Key 1: Jinofer (CRM desk) rung and talking; Exotel says nothing until the end. */
  const talking = async () => {
    await Flow.start(ctx(MON_11AM), q());
    await Flow.gather(ctx(MON_11AM), q());
    await Flow.input(ctx(MON_11AM), q({ digits: '"1"' }));
    expect((await Flow.connect(ctx(MON_11AM), q())).destination.numbers).toEqual([PHONES.Jinofer]);
    return call();
  };
  const transfers = async (id: string) => store.list<CallTransfer>("call_transfers", { eq: { call_id: id } });
  return { store, placed, member, ctx, q, call, talking, transfers };
}

describe("same-call transfer", () => {
  it("Jinofer hands over to Hiren: no new call, the caller hears 'connecting you to Hiren', Hiren answers", async () => {
    const t = await setupLive();
    const c = await t.talking();
    const r = await E.handoverCall(t.ctx(at(MON_11AM, 0.02)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id });
    expect(r.transfer.status).toBe("initiated");
    expect(t.placed).toEqual([]); // nobody is called back

    // Jinofer hangs up after 90 s: the flow's "end" step starts the transfer instead of ending
    const end1 = await Flow.end(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialCallDuration: "90", DialWhomNumber: "09811100001", RecordingUrl: "https://recordings.exotel.com/1.mp3" }));
    expect(end1.select).toBe("dial");
    const answeredAt = (await t.call()).answered_at;
    expect(answeredAt).not.toBeNull();
    // the Greeting after it says who the caller is being connected to
    expect(await Flow.prompt(t.ctx(at(MON_11AM, 0.03)), t.q())).toBe("Please stay on the line. We are connecting you to Hiren.");
    // the Connect after it rings Hiren, never Jinofer again (DialWhomNumber is left over from her leg)
    const c2 = await Flow.connect(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialWhomNumber: "09811100001" }));
    expect(c2.destination.numbers).toEqual([PHONES.Hiren]);

    // Hiren talks for 2 minutes; the second "end" closes the call
    const end2 = await Flow.end(t.ctx(at(MON_11AM, 0.07)), t.q({ DialCallStatus: "completed", DialCallDuration: "120", DialWhomNumber: "09811100002", RecordingUrl: "https://recordings.exotel.com/2.mp3" }));
    expect(end2.select).toBe("ended");
    const done = await t.call();
    expect(done).toMatchObject({ status: "completed", answered_agent_id: t.member("Hiren").id, answered_at: answeredAt });
    expect(done.duration_sec).toBeGreaterThan(150); // from Jinofer's answer to the end
    expect((await t.transfers(done.id)).map((x) => x.status)).toEqual(["answered"]);
    expect(await t.store.list("recordings", { eq: { call_id: done.id } })).toHaveLength(2);
  });

  it("no transfer: when the agent hangs up first the caller hears goodbye and nobody is dialled", async () => {
    const t = await setupLive();
    await t.talking();
    const end = await Flow.end(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialCallDuration: "60", DialWhomNumber: "09811100001" }));
    expect(end.select).toBe("ended");
    expect(await Flow.prompt(t.ctx(at(MON_11AM, 0.03)), t.q())).toBe("Thank you for calling Single Key Advisory. Goodbye.");
    expect((await Flow.connect(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialWhomNumber: "09811100001" }))).destination.numbers).toEqual([]);
    expect((await t.call()).status).toBe("completed");
  });

  it("Hiren does not answer: the transfer fails and the call goes on to the CRM desk without Jinofer", async () => {
    const t = await setupLive();
    const c = await t.talking();
    await E.handoverCall(t.ctx(at(MON_11AM, 0.02)), { callId: c.id, fromMemberId: null, toMemberId: t.member("Hiren").id });
    await Flow.end(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialCallDuration: "90", DialWhomNumber: "09811100001" }));
    await Flow.connect(t.ctx(at(MON_11AM, 0.03)), t.q());
    const next = await Flow.connect(t.ctx(at(MON_11AM, 0.04)), t.q({ DialCallStatus: "no-answer", DialWhomNumber: "09811100002" }));
    expect(next.destination.numbers).not.toContain(PHONES.Jinofer);
    expect((await t.transfers(c.id))[0].status).toBe("no_answer");
  });

  it("the caller hangs up while Hiren rings: completed with Jinofer, transfer not answered, reminder for Hiren", async () => {
    const t = await setupLive();
    const c = await t.talking();
    await E.handoverCall(t.ctx(at(MON_11AM, 0.02)), { callId: c.id, fromMemberId: null, toMemberId: t.member("Hiren").id });
    await Flow.end(t.ctx(at(MON_11AM, 0.03)), t.q({ DialCallStatus: "completed", DialCallDuration: "90", DialWhomNumber: "09811100001" }));
    await E.hangup(t.ctx(at(MON_11AM, 0.04)), c.id);
    const done = await t.call();
    expect(done).toMatchObject({ status: "completed", answered_agent_id: t.member("Jinofer").id });
    expect((await t.transfers(c.id))[0].status).toBe("no_answer");
    const reminders = await t.store.list<Reminder>("reminders", { eq: { call_id: c.id } });
    expect(reminders.some((x) => x.assigned_to === t.member("Hiren").id && x.status === "pending")).toBe(true);
  });

  it("refuses a second waiting transfer, the agent already on the call, an unavailable colleague, and a call in the menu", async () => {
    const t = await setupLive();
    const c = await t.talking();
    await expect(E.handoverCall(t.ctx(MON_11AM), { callId: c.id, fromMemberId: null, toMemberId: t.member("Jinofer").id })).rejects.toThrow(/already with Jinofer/);
    await t.store.update("team_members", t.member("Komal").id, { status: "busy" });
    await expect(E.handoverCall(t.ctx(MON_11AM), { callId: c.id, fromMemberId: null, toMemberId: t.member("Komal").id })).rejects.toThrow(/Komal is busy/);
    await E.handoverCall(t.ctx(MON_11AM), { callId: c.id, fromMemberId: null, toMemberId: t.member("Hiren").id });
    await expect(E.handoverCall(t.ctx(MON_11AM), { callId: c.id, fromMemberId: null, toMemberId: t.member("Hiren").id })).rejects.toThrow(/already waiting|in progress/);

    const t2 = await setupLive();
    await Flow.start(t2.ctx(MON_11AM), t2.q());
    const inMenu = await t2.call();
    await expect(E.handoverCall(t2.ctx(MON_11AM), { callId: inMenu.id, fromMemberId: null, toMemberId: t2.member("Hiren").id })).rejects.toThrow(/live incoming call/);
  });
});

describe("a transfer set up while the agent's phone was still ringing (2026-12-01)", () => {
  it.each(["no-answer", "busy", "failed"])("the agent's phone was still ringing (%s): the transfer goes ahead and rings Hiren (2026-12-04)", async (status) => {
    const t = await setupLive();
    const c = await t.talking(); // Jinofer's phone rings; Exotel can't tell us whether she picked up
    await E.handoverCall(t.ctx(at(MON_11AM, 0.01)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id });
    // Jinofer does not pick up / cuts it: the caller is put through to Hiren, not to the CRM desk
    const next = await Flow.connect(t.ctx(at(MON_11AM, 0.02)), t.q({ DialCallStatus: status, DialWhomNumber: "09811100001" }));
    expect(next.destination.numbers).toEqual(["+919811100002"]); // Hiren
    expect(next.start_call_playback?.value ?? "").not.toContain("CRM");
    const [s] = await t.store.list<{ context: { handover?: { started?: boolean }; trail?: string[] } }>("call_sessions", { eq: { call_id: c.id } });
    expect(s.context.handover?.started).toBe(true);
    expect(s.context.trail?.some((x) => /transfer to Hiren goes ahead/.test(x))).toBe(true);
    // Hiren picks up: the transfer is answered
    await Flow.end(t.ctx(at(MON_11AM, 0.05)), t.q({ DialCallStatus: "completed", DialCallDuration: "40" }));
    expect((await t.transfers(c.id))[0].status).toBe("answered");
  });

  it("choosing someone else replaces the waiting transfer; the same person again is refused (2026-12-04)", async () => {
    const t = await setupLive();
    const c = await t.talking();
    await E.handoverCall(t.ctx(at(MON_11AM, 0.01)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id });
    await E.handoverCall(t.ctx(at(MON_11AM, 0.015)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Komal").id });
    const tr = await t.transfers(c.id);
    expect(tr.map((x) => x.status).sort()).toEqual(["failed", "initiated"]);
    await expect(E.handoverCall(t.ctx(at(MON_11AM, 0.016)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Komal").id })).rejects.toMatchObject({ status: 409 });
    // Jinofer does not pick up: the caller goes to Komal, the latest choice
    const next = await Flow.connect(t.ctx(at(MON_11AM, 0.02)), t.q({ DialCallStatus: "no-answer", DialWhomNumber: "09811100001" }));
    expect(next.destination.numbers).toEqual([PHONES.Komal]);
  });

  it("the caller hangs up before the agent did: the waiting transfer is cancelled too", async () => {
    const t = await setupLive();
    const c = await t.talking();
    await E.handoverCall(t.ctx(at(MON_11AM, 0.01)), { callId: c.id, fromMemberId: t.member("Jinofer").id, toMemberId: t.member("Hiren").id });
    await E.hangup(t.ctx(at(MON_11AM, 0.02)), c.id);
    expect((await t.transfers(c.id))[0].status).toBe("failed");
    expect((await t.call()).ended_at).toBeTruthy();
  });
});
