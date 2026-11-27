import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import * as Flow from "@/lib/telephony/exotel.flow";
import { callbackNumber, canActOnReminder, completeCallbackReminders, linkCallback } from "@/lib/services/reminder.service";
import { reminderCallSchema } from "@/lib/validations";
import { dueGroup } from "@/lib/utils/date";
import type { Store } from "@/lib/data/types";
import type { AuditLog, Call, Reminder, SessionUser } from "@/types";
import { MON_11AM, setup } from "../helpers";

const user = (role: SessionUser["role"], memberId: string | null): SessionUser =>
  ({ id: `u-${role}`, name: role, email: null, role, memberId, mode: "demo" });

async function withReminder(over: Partial<Reminder> = {}) {
  const t = await setup();
  const r = await t.store.insert<Reminder>("reminders", {
    client_id: t.client.id, call_id: null, assigned_to: t.member("Hiren").id, created_by: null,
    title: "Call back about GST notice", due_at: MON_11AM.toISOString(), status: "pending", source: "manual", ...over,
  });
  /** What "Call now" does on the server (route /api/reminders/[id]/call). */
  const callNow = async (result?: "answered" | "busy" | "no_answer") => {
    const to = await callbackNumber(t.store, r);
    const call = await E.placeOutbound(t.ctx(MON_11AM), { agentId: t.member("Hiren").id, to: to! });
    await linkCallback(t.store, r.id, call.id, t.member("Hiren").id);
    return result ? E.completeOutbound(t.ctx(MON_11AM), call.id, result) : call;
  };
  const reload = async () => (await t.store.get<Reminder>("reminders", r.id))!;
  return { ...t, r, callNow, reload };
}

describe("Call now on a reminder", () => {
  it("dials the client's primary number and closes the reminder when the client answers", async () => {
    const t = await withReminder();
    const call = await t.callNow("answered");
    expect(call).toMatchObject({ direction: "outbound", to_number: t.phone, status: "answered" });
    expect(await t.reload()).toMatchObject({ status: "done", callback_call_id: call.id });
    const audit = await t.store.list<AuditLog>("audit_logs", { eq: { entity: "reminder", entity_id: t.r.id } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["callback_call", "auto_done"]));
  });

  it("keeps the reminder open when the client does not pick up", async () => {
    const t = await withReminder();
    const call = await t.callNow("no_answer");
    expect(await t.reload()).toMatchObject({ status: "pending", callback_call_id: call.id });
  });

  it("dials the number of the call the reminder came from (an unknown caller)", async () => {
    const t = await withReminder();
    const inbound = await t.store.insert<Call>("calls", {
      direction: "inbound", client_id: null, from_number: "+919876500011", to_number: "OPERATIONS", status: "voicemail",
      is_simulated: true, provider: "simulation", started_at: MON_11AM.toISOString(),
    });
    expect(await callbackNumber(t.store, { ...t.r, client_id: null, call_id: inbound.id })).toBe("+919876500011");
  });

  it("has no number for a reminder without a client or call", async () => {
    const t = await withReminder({ client_id: null });
    expect(await callbackNumber(t.store, t.r)).toBeNull();
    // the placeholder "OPERATIONS" line is never dialled
    const call = await t.store.insert<Call>("calls", {
      direction: "outbound", client_id: null, from_number: "OPERATIONS", to_number: "OPERATIONS", status: "failed",
      is_simulated: true, provider: "simulation", started_at: MON_11AM.toISOString(),
    });
    expect(await callbackNumber(t.store, { ...t.r, call_id: call.id })).toBeNull();
  });

  it("closes the reminder from Exotel's 'answered' status callback, once", async () => {
    const t = await withReminder();
    const call = await t.callNow();
    await Flow.outboundStatus(t.ctx(MON_11AM), { CustomField: call.id, EventType: "answered", Status: "in-progress" });
    expect((await t.reload()).status).toBe("done");
    await Flow.outboundStatus(t.ctx(MON_11AM), { CustomField: call.id, EventType: "terminal", Status: "completed", ConversationDuration: 40 });
    const audit = await t.store.list<AuditLog>("audit_logs", { eq: { entity: "reminder", entity_id: t.r.id, action: "auto_done" } });
    expect(audit).toHaveLength(1);
  });

  it("leaves a reminder that was cancelled meanwhile, and ignores inbound calls", async () => {
    const t = await withReminder();
    const call = await t.callNow();
    await t.store.update("reminders", t.r.id, { status: "cancelled" });
    await E.completeOutbound(t.ctx(MON_11AM), call.id, "answered");
    expect((await t.reload()).status).toBe("cancelled");
    expect(await completeCallbackReminders(t.store, { id: call.id, direction: "inbound" })).toEqual([]);
  });

  it("never fails the call when the reminder update fails (e.g. migration not applied yet)", async () => {
    const t = await withReminder();
    const call = await t.callNow();
    const broken: Store = new Proxy(t.store, {
      get(target, prop, recv) {
        if (prop === "list") return (table: string, q: unknown) => table === "reminders" ? Promise.reject(new Error("column callback_call_id does not exist")) : target.list(table as never, q as never);
        const v = Reflect.get(target, prop, recv);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const done = await E.completeOutbound({ ...t.ctx(MON_11AM), store: broken }, call.id, "answered");
    expect(done.status).toBe("answered");
  });

  it("only staff or the reminder's owner may call it back", async () => {
    const t = await withReminder();
    expect(canActOnReminder(user("agent", t.member("Hiren").id), t.r)).toBe(true);
    expect(canActOnReminder(user("agent", t.member("Shruti").id), t.r)).toBe(false);
    expect(canActOnReminder(user("agent", null), t.r)).toBe(false);
    expect(canActOnReminder(user("crm_desk", null), t.r)).toBe(true);
  });

  it("validates the request body", () => {
    expect(reminderCallSchema.safeParse({ idempotencyKey: "abcdefgh" }).success).toBe(true);
    expect(reminderCallSchema.safeParse({ idempotencyKey: "short" }).success).toBe(false);
    expect(reminderCallSchema.safeParse({ idempotencyKey: "abcdefgh", result: "maybe" }).success).toBe(false);
    expect(reminderCallSchema.safeParse({}).success).toBe(false);
  });
});

describe("reminder groups", () => {
  const now = new Date(2026, 10, 26, 15, 0); // local time, like the browser
  it("splits pending reminders into overdue, today and upcoming", () => {
    expect(dueGroup(new Date(2026, 10, 26, 14, 59).toISOString(), now)).toBe("Overdue");
    expect(dueGroup(now.toISOString(), now)).toBe("Overdue"); // due right now
    expect(dueGroup(new Date(2026, 10, 26, 23, 30).toISOString(), now)).toBe("Today");
    expect(dueGroup(new Date(2026, 10, 27, 0, 0).toISOString(), now)).toBe("Upcoming");
  });
});
