import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { canHearRecording, scopeFor } from "@/lib/services/access.service";
import { listCalls, getCallDetail } from "@/lib/services/call.service";
import { assignCall, listAssignments, updateAssignment } from "@/lib/services/call-assignment.service";
import { callbackNumber, createReminder } from "@/lib/services/reminder.service";
import { suggestPhones } from "@/lib/services/phone-suggest.service";
import { callAssignSchema, reminderSchema } from "@/lib/validations";
import type { Call, Reminder, SessionUser } from "@/types";
import { at, MON_11AM, setup } from "../helpers";

/** 2026-11-30: a phone number on reminders, and assigning a call to a colleague with a note. */
const userOf = (t: Awaited<ReturnType<typeof setup>>, name: string, role: SessionUser["role"] = "agent"): SessionUser => {
  const m = t.member(name);
  return { id: m.id, name, email: null, role, memberId: m.id, mode: "demo" };
};

/** An unknown caller's call answered by Hiren (GST), ended. */
async function hirensCall(t: Awaited<ReturnType<typeof setup>>) {
  const s = await E.startInbound(t.ctx(MON_11AM), { from: "+919811155566" });
  await E.handleInput(t.ctx(MON_11AM), s.callId, "6");
  await E.handleDialResult(t.ctx(MON_11AM), s.callId, "answered", { answeredBy: t.member("Hiren").id });
  await E.hangup(t.ctx(at(MON_11AM, 0.1)), s.callId);
  return (await t.store.get<Call>("calls", s.callId))!;
}

describe("reminder phone number", () => {
  it("accepts a typed number (normalised), empty means none, rejects junk", () => {
    const base = { title: "Call back", due_at: new Date(Date.now() + 3600_000).toISOString() };
    expect(reminderSchema.parse({ ...base, phone: "98765 43210" }).phone).toBe("+919876543210");
    expect(reminderSchema.parse({ ...base, phone: "" }).phone).toBeNull();
    expect(reminderSchema.parse(base).phone).toBeUndefined();
    expect(reminderSchema.safeParse({ ...base, phone: "call me" }).success).toBe(false);
    expect(reminderSchema.safeParse({ ...base, phone: "12" }).success).toBe(false);
  });

  it("Call now dials the reminder's own number before the call's or client's", async () => {
    const t = await setup();
    const r = await createReminder(t.store, reminderSchema.parse({ title: "Send challan", due_at: new Date(Date.now() + 3600_000).toISOString(), client_id: t.client.id, phone: "+91 99090 22001" }), userOf(t, "Hiren"));
    expect(r.phone).toBe("+919909022001");
    expect(await callbackNumber(t.store, r)).toBe("+919909022001");
    // without a phone: the client's primary number, as before
    const r2 = await createReminder(t.store, reminderSchema.parse({ title: "Old way", due_at: new Date(Date.now() + 3600_000).toISOString(), client_id: t.client.id }), userOf(t, "Hiren"));
    expect(await callbackNumber(t.store, r2 as Reminder)).toBe(t.phone);
  });

  it("suggests the client's numbers, clients by name, and recent callers", async () => {
    const t = await setup();
    await hirensCall(t);
    const byClient = await suggestPhones(t.store, { clientId: t.client.id });
    expect(byClient[0]).toMatchObject({ phone: t.phone });
    expect(byClient[0].label).toContain("Rahul Client");
    expect((await suggestPhones(t.store, { q: "rahul" })).map((p) => p.phone)).toContain(t.phone);
    expect((await suggestPhones(t.store, {})).map((p) => p.phone)).toContain("+919811155566");
    expect((await suggestPhones(t.store, { q: "55566" })).map((p) => p.phone)).toEqual(["+919811155566"]);
  });
});

describe("assigning a call", () => {
  it("Hiren assigns his call to Sneha with a note: she sees it, can hear it, and finds it under Assigned calls", async () => {
    const t = await setup();
    const call = await hirensCall(t);
    const hiren = userOf(t, "Hiren"), sneha = userOf(t, "Sneha");
    // before: Sneha may not see or hear it
    expect((await listCalls(t.store, {}, await scopeFor(t.store, sneha))).map((c) => c.id)).not.toContain(call.id);
    expect(canHearRecording(sneha, await scopeFor(t.store, sneha), call)).toBe(false);

    const input = callAssignSchema.parse({ call_id: call.id, assigned_to: sneha.memberId, note: "  Please send the GST challan copy  " });
    const a = await assignCall(t.store, hiren, await scopeFor(t.store, hiren), input);
    expect(a).toMatchObject({ status: "open", assigned_by: hiren.memberId, note: "Please send the GST challan copy" });

    const scope = await scopeFor(t.store, sneha);
    expect((await listCalls(t.store, {}, scope)).map((c) => c.id)).toContain(call.id);
    expect(canHearRecording(sneha, scope, call)).toBe(true);
    const detail = await getCallDetail(t.store, call.id, { scope, user: sneha });
    expect(detail.assignments).toHaveLength(1);
    expect(detail.assignments[0]).toMatchObject({ assigned_to_name: "Sneha", assigned_by_name: "Hiren" });

    const mine = await listAssignments(t.store, sneha, { box: "to_me", status: "open" });
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ assigned_by_name: "Hiren", call: { number: "+919811155566", agent_name: "Hiren" } });
    expect(await listAssignments(t.store, hiren, { box: "by_me" })).toHaveLength(1);

    // Sneha marks it done; it leaves her open list but she can still open the call
    await updateAssignment(t.store, sneha, { id: a.id, status: "done" });
    expect(await listAssignments(t.store, sneha, { box: "to_me", status: "open" })).toEqual([]);
    expect((await listCalls(t.store, {}, await scopeFor(t.store, sneha))).map((c) => c.id)).toContain(call.id);
  });

  it("refuses: assigning to yourself, an inactive member, a call you can't open, a second open assignment", async () => {
    const t = await setup();
    const call = await hirensCall(t);
    const hiren = userOf(t, "Hiren");
    const scope = await scopeFor(t.store, hiren);
    await expect(assignCall(t.store, hiren, scope, { call_id: call.id, assigned_to: hiren.memberId!, note: null })).rejects.toThrow(/yourself/);
    await t.store.update("team_members", t.member("Komal").id, { is_active: false });
    await expect(assignCall(t.store, hiren, scope, { call_id: call.id, assigned_to: t.member("Komal").id, note: null })).rejects.toThrow(/active team member/);
    // Rajat never touched the call (unknown caller, not his): he cannot assign it
    const rajat = userOf(t, "Rajat");
    await expect(assignCall(t.store, rajat, await scopeFor(t.store, rajat), { call_id: call.id, assigned_to: t.member("Sneha").id, note: null })).rejects.toThrow(/not found/i);
    await assignCall(t.store, hiren, scope, { call_id: call.id, assigned_to: t.member("Sneha").id, note: null });
    await expect(assignCall(t.store, hiren, scope, { call_id: call.id, assigned_to: t.member("Sneha").id, note: null })).rejects.toThrow(/already assigned/);
  });

  it("only the assignee, the assigner or staff can change it; only staff see 'all'", async () => {
    const t = await setup();
    const call = await hirensCall(t);
    const hiren = userOf(t, "Hiren");
    const a = await assignCall(t.store, hiren, await scopeFor(t.store, hiren), { call_id: call.id, assigned_to: t.member("Sneha").id, note: null });
    await expect(updateAssignment(t.store, userOf(t, "Rajat"), { id: a.id, status: "done" })).rejects.toThrow(/Only the person/);
    expect((await updateAssignment(t.store, userOf(t, "Jinofer", "crm_desk"), { id: a.id, status: "done" })).status).toBe("done");
    await expect(listAssignments(t.store, userOf(t, "Rajat"), { box: "all" })).rejects.toThrow(/Only admins/);
    expect(await listAssignments(t.store, userOf(t, "Jinofer", "crm_desk"), { box: "all" })).toHaveLength(1);
  });

  it("validates the request: ids must be uuids, the note at most 1000 characters", () => {
    const id = "6f1c1e2a-1111-4222-8333-944455556666";
    expect(callAssignSchema.safeParse({ call_id: "x", assigned_to: id }).success).toBe(false);
    expect(callAssignSchema.safeParse({ call_id: id, assigned_to: id, note: "a".repeat(1001) }).success).toBe(false);
    expect(callAssignSchema.parse({ call_id: id, assigned_to: id, note: "" }).note).toBeNull();
  });
});

describe("the assigner is told when an assigned call is completed (2026-12-01)", () => {
  it("Sneha completes it: Hiren gets a notice until he has seen it; reopened and done again: notice again", async () => {
    const { markAssignmentsSeen } = await import("@/lib/services/call-assignment.service");
    const { callAssignSeenSchema } = await import("@/lib/validations");
    const t = await setup();
    const call = await hirensCall(t);
    const hiren = userOf(t, "Hiren"), sneha = userOf(t, "Sneha");
    const a = await assignCall(t.store, hiren, await scopeFor(t.store, hiren), { call_id: call.id, assigned_to: sneha.memberId!, note: "Send the challan" });
    expect(await listAssignments(t.store, hiren, { box: "by_me", unseen: true })).toEqual([]);
    await updateAssignment(t.store, sneha, { id: a.id, status: "done" });
    const notice = await listAssignments(t.store, hiren, { box: "by_me", unseen: true });
    expect(notice).toHaveLength(1);
    expect(notice[0]).toMatchObject({ assigned_to_name: "Sneha", note: "Send the challan", status: "done" });
    // only Hiren can mark his notice seen
    expect(await markAssignmentsSeen(t.store, sneha, [a.id])).toEqual({ marked: 0 });
    expect(await markAssignmentsSeen(t.store, hiren, [a.id])).toEqual({ marked: 1 });
    expect(await listAssignments(t.store, hiren, { box: "by_me", unseen: true })).toEqual([]);
    // reopened and done again: told again
    await updateAssignment(t.store, sneha, { id: a.id, status: "open" });
    await updateAssignment(t.store, sneha, { id: a.id, status: "done" });
    expect(await listAssignments(t.store, hiren, { box: "by_me", unseen: true })).toHaveLength(1);
    // Hiren marks it done himself: no notice to himself
    await updateAssignment(t.store, hiren, { id: a.id, status: "open" });
    await updateAssignment(t.store, hiren, { id: a.id, status: "done" });
    expect(await listAssignments(t.store, hiren, { box: "by_me", unseen: true })).toEqual([]);
    // validation
    expect(callAssignSeenSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(callAssignSeenSchema.safeParse({ ids: ["x"] }).success).toBe(false);
    expect(callAssignSeenSchema.safeParse({ ids: Array(101).fill(a.id) }).success).toBe(false);
  });
});

describe("an assigned call shares the caller's records (2026-12-01)", () => {
  it("Sneha gets the caller's earlier calls with recordings, transcripts and notes, in the Assigned tab", async () => {
    const { assignmentRecords } = await import("@/lib/services/call-assignment.service");
    const t = await setup();
    const hiren = userOf(t, "Hiren"), sneha = userOf(t, "Sneha");
    // an earlier call from the same number, recorded and transcribed, with a note
    const earlier = await hirensCall(t);
    const rec = await t.store.insert<{ id: string }>("recordings", { call_id: earlier.id, kind: "call", provider_url: "https://recordings.exotel.com/a.mp3", transcript: "Namaste", transcript_status: "done" });
    await t.store.insert("notes", { call_id: earlier.id, client_id: null, author_id: hiren.memberId, body: "Wants GST challan" });
    // the call that is assigned (e.g. a later one), and a call from someone else
    const later = await t.store.insert<Call>("calls", { direction: "inbound", from_number: "+919811155566", to_number: "+919513886363", status: "missed", routed_agent_id: hiren.memberId, started_at: new Date().toISOString(), ended_at: new Date().toISOString(), is_simulated: false });
    const other = await E.startInbound(t.ctx(MON_11AM), { from: "+919800000999" });
    // before: Sneha can't hear the earlier recording
    expect(canHearRecording(sneha, await scopeFor(t.store, sneha), earlier)).toBe(false);

    const a = await assignCall(t.store, hiren, await scopeFor(t.store, hiren), { call_id: later.id, assigned_to: sneha.memberId!, note: "Call back" });
    const scope = await scopeFor(t.store, sneha);
    expect(canHearRecording(sneha, scope, earlier)).toBe(true);
    expect(canHearRecording(sneha, scope, (await t.store.get<Call>("calls", other.callId))!)).toBe(false);

    const [card] = await listAssignments(t.store, sneha, { box: "to_me" });
    expect(card.call).toMatchObject({ history_calls: 2, history_recordings: 1, history_transcripts: 1 });
    const r = await assignmentRecords(t.store, sneha, a.id);
    expect(r.calls.map((c) => c.id)).toEqual(expect.arrayContaining([earlier.id, later.id]));
    expect(r.calls).toHaveLength(2);
    expect(r.calls.find((c) => c.id === later.id)!.assigned).toBe(true);
    expect(r.calls.find((c) => c.id === earlier.id)!.recordings[0]).toMatchObject({ id: rec.id, transcript: "Namaste", transcript_status: "done" });
    expect(r.notes.map((n) => n.body)).toEqual(["Wants GST challan"]);
    // someone else may not read them
    await expect(assignmentRecords(t.store, userOf(t, "Rajat"), a.id)).rejects.toThrow(/not found/i);
    expect((await assignmentRecords(t.store, hiren, a.id)).calls).toHaveLength(2);
  });
});
