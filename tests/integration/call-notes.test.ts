import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { canSeeNote, createNote } from "@/lib/services/note.service";
import { linkCallToClient } from "@/lib/services/client.service";
import { scopeFor } from "@/lib/services/access.service";
import { noteSchema } from "@/lib/validations";
import type { Call, Note, SessionUser } from "@/types";
import { MON_11AM, setup } from "../helpers";

const agent = (t: Awaited<ReturnType<typeof setup>>, name = "Jinofer", role: SessionUser["role"] = "agent"): SessionUser => {
  const m = t.member(name);
  return { id: m.id, name, email: null, role, memberId: m.id, mode: "demo" };
};

describe("call notes (screen-pop)", () => {
  it("saves a note on the ringing call, tied to the caller's client and the agent", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    await E.handleInput(t.ctx(MON_11AM), s.callId, "1"); // ringing the CRM desk
    const input = noteSchema.parse({ client_id: t.client.id, call_id: s.callId, body: "  Wants GST filing status  " });
    const note = await createNote(t.store, input, agent(t));
    expect(note).toMatchObject({ client_id: t.client.id, call_id: s.callId, body: "Wants GST filing status", author_id: t.member("Jinofer").id });
    expect(await t.store.list<Note>("notes", { eq: { call_id: s.callId } })).toHaveLength(1);
  });

  it("rejects a note that points at another client's call", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone }); // Rahul Client's call
    const other = await t.store.insert<{ id: string }>("clients", { name: "Other Client", status: "active" });
    await expect(createNote(t.store, { client_id: other.id, call_id: s.callId, body: "x" }, agent(t)))
      .rejects.toMatchObject({ status: 400, message: "This call belongs to another client" });
    expect(await t.store.list("notes")).toHaveLength(0);
  });

  it("rejects unknown calls and clients", async () => {
    const t = await setup();
    const missing = "00000000-0000-4000-8000-000000000000";
    await expect(createNote(t.store, { client_id: t.client.id, call_id: missing, body: "x" }, agent(t))).rejects.toMatchObject({ status: 404 });
    await expect(createNote(t.store, { client_id: missing, body: "x" }, agent(t))).rejects.toMatchObject({ status: 404 });
  });

  it("unknown caller: saves a call-only note, then moves it to the client when the number is linked", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: "+919811122233" }); // not a client
    const note = await createNote(t.store, noteSchema.parse({ call_id: s.callId, body: "Asked about ITR refund" }), agent(t, "Jinofer", "crm_desk"));
    expect(note).toMatchObject({ client_id: null, call_id: s.callId });

    await linkCallToClient(t.store, s.callId, t.client.id, null);
    expect((await t.store.get<Note>("notes", note.id))!.client_id).toBe(t.client.id);
  });

  it("a note given only the call takes the call's client", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const note = await createNote(t.store, { call_id: s.callId, body: "x" }, agent(t));
    expect(note.client_id).toBe(t.client.id);
  });

  it("call-only notes are visible to whoever may see the call, hidden from other agents", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: "+919811122233" });
    await E.handleInput(t.ctx(MON_11AM), s.callId, "1"); // rings Jinofer (CRM desk)
    const note = await createNote(t.store, { call_id: s.callId, body: "x" }, agent(t, "Jinofer"));
    const call = (await t.store.get<Call>("calls", s.callId))!;
    const calls = new Map([[call.id, call]]);
    expect(canSeeNote(await scopeFor(t.store, agent(t, "Jinofer")), note, calls)).toBe(true);
    expect(canSeeNote(await scopeFor(t.store, agent(t, "Sneha")), note, calls)).toBe(false);
    // and an agent can't write onto a call they can't see
    await expect(createNote(t.store, { call_id: s.callId, body: "x" }, agent(t, "Sneha"))).rejects.toMatchObject({ status: 404 });
  });

  it("validates the text: required, trimmed, at most 5000 characters", () => {
    expect(noteSchema.safeParse({ body: "no client and no call" }).success).toBe(false);
    const base = { client_id: "00000000-0000-4000-8000-000000000001" };
    expect(noteSchema.safeParse({ ...base, body: "   " }).success).toBe(false);
    expect(noteSchema.safeParse({ ...base, body: "x".repeat(5001) }).success).toBe(false);
    expect(noteSchema.safeParse({ ...base, body: "ok", call_id: "not-a-uuid" }).success).toBe(false);
    expect(noteSchema.safeParse({ ...base, body: "x".repeat(5000) }).success).toBe(true);
  });
});
