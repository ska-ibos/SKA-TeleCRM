import type { Store } from "../data/types";
import { badRequest, forbidden, notFound } from "../data/types";
import type { Call, Client, ClientPhone, Reminder, SessionUser, TeamMember } from "@/types";
import type { z } from "zod";
import type { reminderSchema, reminderUpdateSchema } from "../validations";
import { audit } from "./audit.service";

export async function listReminders(store: Store, f: { status?: string; assignedTo?: string } = {}) {
  const eq: Record<string, unknown> = {};
  if (f.status) eq.status = f.status;
  if (f.assignedTo) eq.assigned_to = f.assignedTo;
  const [rows, team, clients] = await Promise.all([
    store.list<Reminder>("reminders", { eq, order: { column: "due_at" }, limit: 500 }),
    store.list<TeamMember>("team_members"), store.list<Client>("clients"),
  ]);
  return rows.map((r) => ({
    ...r,
    assigned_name: team.find((m) => m.id === r.assigned_to)?.full_name ?? null,
    client_name: clients.find((c) => c.id === r.client_id)?.name ?? null,
  }));
}

export async function createReminder(store: Store, input: z.infer<typeof reminderSchema>, user: SessionUser) {
  if (new Date(input.due_at).getTime() < Date.now() - 60_000) throw badRequest("Due date must be in the future", { due_at: "Due date must be in the future" });
  if (input.client_id && !(await store.get("clients", input.client_id))) throw notFound("Client");
  if (input.assigned_to && !(await store.get("team_members", input.assigned_to))) throw notFound("Assignee");
  const r = await store.insert<Reminder>("reminders", {
    ...input, assigned_to: input.assigned_to ?? user.memberId, created_by: user.memberId, status: "pending", source: "manual",
  });
  await audit(store, user.memberId, "create", "reminder", r.id, { title: r.title });
  return r;
}

export async function updateReminder(store: Store, input: z.infer<typeof reminderUpdateSchema>, user: SessionUser) {
  const r = await store.get<Reminder>("reminders", input.id);
  if (!r) throw notFound("Reminder");
  const staff = ["admin", "crm_desk", "manager"].includes(user.role);
  if (!staff && r.assigned_to !== user.memberId && r.created_by !== user.memberId) throw forbidden("You can only update your own reminders");
  const { id, ...fields } = input;
  // rescheduled: notify again at the new time
  const patch = fields.due_at && fields.due_at !== r.due_at ? { ...fields, notified_at: null, notify_error: null } : fields;
  const updated = await store.update<Reminder>("reminders", id, patch);
  await audit(store, user.memberId, "update", "reminder", id, patch);
  return updated;
}

/** Staff may act on any reminder; others only on reminders assigned to or created by them. */
export function canActOnReminder(user: SessionUser, r: Reminder) {
  return ["admin", "crm_desk", "manager"].includes(user.role) || (!!user.memberId && (r.assigned_to === user.memberId || r.created_by === user.memberId));
}

/**
 * The number "Call now" dials: the number that called (or was called) on the reminder's call,
 * otherwise the client's primary number, otherwise any number of the client.
 */
export async function callbackNumber(store: Store, r: Reminder): Promise<string | null> {
  // a number typed or picked on the reminder (2026-11-30) comes first
  if (r.phone && /^\+\d{8,15}$/.test(r.phone)) return r.phone;
  if (r.call_id) {
    const call = await store.get<Call>("calls", r.call_id);
    if (call) {
      const n = call.direction === "inbound" ? call.from_number : call.to_number;
      if (/^\+\d{8,15}$/.test(n)) return n; // a real number, not the "OPERATIONS" placeholder
    }
  }
  if (r.client_id) {
    const phones = await store.list<ClientPhone>("client_phone_numbers", { eq: { client_id: r.client_id } });
    const p = phones.find((x) => x.is_primary) ?? phones[0];
    if (p) return p.phone;
  }
  return null;
}

/** Remember which call was placed for a reminder, so answering it closes the reminder. */
export async function linkCallback(store: Store, reminderId: string, callId: string, actorId: string | null) {
  const r = await store.update<Reminder>("reminders", reminderId, { callback_call_id: callId });
  await audit(store, actorId, "callback_call", "reminder", reminderId, { call_id: callId });
  return r;
}

/**
 * The client answered a "Call now" callback: mark its reminder done (once; duplicates and
 * reminders already closed by hand are left alone). Returns the reminders closed.
 */
export async function completeCallbackReminders(store: Store, call: Pick<Call, "id" | "direction">) {
  if (call.direction !== "outbound") return [];
  const open = await store.list<Reminder>("reminders", { eq: { callback_call_id: call.id, status: "pending" } });
  const done: Reminder[] = [];
  for (const r of open) {
    done.push(await store.update<Reminder>("reminders", r.id, { status: "done" }));
    await audit(store, null, "auto_done", "reminder", r.id, { reason: "Client answered the callback", call_id: call.id });
  }
  return done;
}
