import { describe, expect, it } from "vitest";
import { pickPhones } from "@/lib/services/phone-suggest.service";
import { scopeFor } from "@/lib/services/access.service";
import type { Call, SessionUser } from "@/types";
import { setup } from "../helpers";

/** 2026-12-01: the reminder form's "Choose" picker: Missed calls and Clients tabs, with search. */
const userOf = (t: Awaited<ReturnType<typeof setup>>, name: string, role: SessionUser["role"] = "agent"): SessionUser => {
  const m = t.member(name);
  return { id: m.id, name, email: null, role, memberId: m.id, mode: "demo" };
};

async function missed(t: Awaited<ReturnType<typeof setup>>, from: string, opts: Partial<Call> = {}) {
  return t.store.insert<Call>("calls", {
    direction: "inbound", from_number: from, to_number: "+919513886363", status: "missed",
    started_at: new Date(Date.now() - 3600_000).toISOString(), ended_at: new Date().toISOString(), is_simulated: false, ...opts,
  });
}

describe("phone picker", () => {
  it("Missed calls: one row per number, newest first, linked to the call and client; searchable", async () => {
    const t = await setup();
    const old = await missed(t, t.phone, { client_id: t.client.id, started_at: new Date(Date.now() - 7200_000).toISOString() });
    const latest = await missed(t, t.phone, { client_id: t.client.id });
    await missed(t, "+919811155566", { status: "voicemail" });
    await missed(t, "+919822200000", { status: "completed" }); // answered: not listed
    await missed(t, "+919833300000", { started_at: new Date(Date.now() - 40 * 86400_000).toISOString() }); // too old
    await missed(t, "+919844400000", { is_simulated: true }); // test call: not listed
    const all = await pickPhones(t.store, { all: true }, { source: "missed" });
    expect(all.map((p) => p.phone)).toEqual([t.phone, "+919811155566"]);
    expect(all[0]).toMatchObject({ name: "Rahul Client", call_id: latest.id, client_id: t.client.id });
    expect(all[0].detail).toMatch(/missed · .* · 2 missed calls/);
    expect(all[0].call_id).not.toBe(old.id);
    expect(all[1]).toMatchObject({ name: "Unknown caller", client_id: null });
    expect((await pickPhones(t.store, { all: true }, { source: "missed", q: "rahul" })).map((p) => p.phone)).toEqual([t.phone]);
    expect((await pickPhones(t.store, { all: true }, { source: "missed", q: "55566" })).map((p) => p.phone)).toEqual(["+919811155566"]);
  });

  it("Missed calls follow who may see the call: an agent sees only the calls that rang them", async () => {
    const t = await setup();
    await missed(t, "+919811155566", { routed_agent_id: t.member("Hiren").id });
    await missed(t, "+919811177777", { routed_agent_id: t.member("Sneha").id });
    const hiren = userOf(t, "Hiren");
    expect((await pickPhones(t.store, await scopeFor(t.store, hiren), { source: "missed" })).map((p) => p.phone)).toEqual(["+919811155566"]);
    const desk = userOf(t, "Jinofer", "crm_desk");
    expect(await pickPhones(t.store, await scopeFor(t.store, desk), { source: "missed" })).toHaveLength(2);
  });

  it("Clients: every client's numbers, A to Z, searchable by name or digits", async () => {
    const t = await setup();
    const b = await t.store.insert<{ id: string }>("clients", { name: "Anand Traders", company: "Anand & Co", status: "active" });
    await t.store.insert("client_phone_numbers", { client_id: b.id, phone: "+919900011122", label: "office", is_primary: true });
    const rows = await pickPhones(t.store, { all: true }, { source: "clients" });
    expect(rows.map((r) => r.name)).toEqual(["Anand Traders", "Rahul Client"]);
    expect(rows[0]).toMatchObject({ phone: "+919900011122", client_id: b.id, call_id: null });
    expect(rows[0].detail).toContain("Anand & Co");
    expect((await pickPhones(t.store, { all: true }, { source: "clients", q: "rahul" })).map((r) => r.phone)).toEqual([t.phone]);
    expect((await pickPhones(t.store, { all: true }, { source: "clients", q: "11122" })).map((r) => r.name)).toEqual(["Anand Traders"]);
  });
});
