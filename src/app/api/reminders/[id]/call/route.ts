import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, engineCtx } from "@/lib/api/context";
import { reminderCallSchema, uuid } from "@/lib/validations";
import { completeOutbound, placeOutbound } from "@/lib/routing/routing.engine";
import { withIdempotency } from "@/lib/services/idempotency.service";
import { audit } from "@/lib/services/audit.service";
import { callbackNumber, canActOnReminder, linkCallback } from "@/lib/services/reminder.service";
import { badRequest, forbidden, notFound } from "@/lib/data/types";
import type { Reminder } from "@/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * "Call now" on a reminder: click-to-call from the signed-in agent to the reminder's caller.
 * Exotel rings the agent's mobile first, then the client. When the client answers, the
 * reminder is marked done automatically (completeOutbound -> completeCallbackReminders).
 */
export const POST = api<Ctx>(async (req, ctx) => {
  const { store, user } = await apiCtx("calls:outbound");
  const id = uuid.parse((await ctx.params).id);
  const input = reminderCallSchema.parse(await readJson(req));
  const r = await store.get<Reminder>("reminders", id);
  if (!r) throw notFound("Reminder");
  if (!canActOnReminder(user, r)) throw forbidden("You can only call back your own reminders");
  if (r.status !== "pending") throw badRequest(`This reminder is already ${r.status}`);
  if (!user.memberId) throw badRequest("Your login is not linked to a team member, so there is no phone to ring first. Ask an admin to link you on the Team page.");
  const to = await callbackNumber(store, r);
  if (!to) throw badRequest("No phone number to call: link this reminder to a client with a number, or call from the client's page");

  const ectx = await engineCtx();
  const call = await withIdempotency(store, ectx.provider.name, `reminder-call:${user.id}:${input.idempotencyKey}`, async () => {
    const placed = await placeOutbound(ectx, { agentId: user.memberId!, to });
    await linkCallback(store, r.id, placed.id, user.memberId);
    // simulation: apply the chosen outcome after linking, so "answered" closes the reminder like a real call
    if (ectx.provider.isSimulation && input.result) {
      return completeOutbound(ectx, placed.id, input.result);
    }
    return placed;
  }, { payload: { id, ...input } });
  await audit(store, user.memberId, "outbound_call", "call", call.id, { reminder_id: r.id, simulated: ectx.provider.isSimulation });
  return ok({ call, to }, 201);
}, { limit: 30 });
