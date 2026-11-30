import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { canHearRecording, scopeFor } from "@/lib/services/access.service";
import { listCalls } from "@/lib/services/call.service";
import type { Call, SessionUser } from "@/types";
import { at, MON_11AM, setup } from "../helpers";

/**
 * 2026-11-30: a transfer moves the call to the colleague, and the agent who handed it over
 * lost it from their Call History. Both agents now keep it.
 */
const userOf = (t: Awaited<ReturnType<typeof setup>>, name: string): SessionUser => {
  const m = t.member(name);
  return { id: m.id, name, email: null, role: "agent", memberId: m.id, mode: "demo" };
};

async function handedOver(t: Awaited<ReturnType<typeof setup>>) {
  // unknown caller, GST: Hiren answers, then hands the call to Shruti
  const s = await E.startInbound(t.ctx(MON_11AM), { from: "+919811100001" });
  await E.handleInput(t.ctx(MON_11AM), s.callId, "6");
  await E.handleDialResult(t.ctx(MON_11AM), s.callId, "answered");
  const before = (await t.store.get<Call>("calls", s.callId))!;
  await E.transferCall(t.ctx(MON_11AM), { callId: s.callId, fromMemberId: before.answered_agent_id, toMemberId: t.member("Shruti").id, result: "answered" });
  await E.hangup(t.ctx(at(MON_11AM, 0.1)), s.callId);
  return { callId: s.callId, first: before.answered_agent_id! };
}

describe("transferred calls stay in both agents' history", () => {
  it("the agent who handed the call over still sees it, can hear it, and is named on the row", async () => {
    const t = await setup();
    const { callId, first } = await handedOver(t);
    const firstName = (await t.store.get<{ full_name: string }>("team_members", first))!.full_name;
    expect(firstName).not.toBe("Shruti");
    const call = (await t.store.get<Call>("calls", callId))!;
    expect(call.answered_agent_id).toBe(t.member("Shruti").id); // the call now belongs to the colleague
    expect([call.routed_agent_id, call.initiated_by]).not.toContain(first); // so without the transfer rule the first agent would lose it

    const firstScope = await scopeFor(t.store, userOf(t, firstName));
    const rows = await listCalls(t.store, {}, firstScope);
    expect(rows.map((c) => c.id)).toContain(callId);
    expect(rows.find((c) => c.id === callId)).toMatchObject({ agent_name: "Shruti", transferred_from_name: firstName });
    expect(canHearRecording(userOf(t, firstName), firstScope, call)).toBe(true);

    const shrutiScope = await scopeFor(t.store, userOf(t, "Shruti"));
    expect((await listCalls(t.store, {}, shrutiScope)).map((c) => c.id)).toContain(callId);
  });

  it("the agent filter finds the call under both agents; an uninvolved agent still cannot see it", async () => {
    const t = await setup();
    const { callId, first } = await handedOver(t);
    expect((await listCalls(t.store, { agentId: first })).map((c) => c.id)).toContain(callId);
    expect((await listCalls(t.store, { agentId: t.member("Shruti").id })).map((c) => c.id)).toContain(callId);

    const sneha = await scopeFor(t.store, userOf(t, "Sneha"));
    expect((await listCalls(t.store, {}, sneha)).map((c) => c.id)).not.toContain(callId);
    expect(canHearRecording(userOf(t, "Sneha"), sneha, (await t.store.get<Call>("calls", callId))!)).toBe(false);
  });
});
