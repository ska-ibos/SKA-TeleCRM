import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, engineCtx } from "@/lib/api/context";
import { callbackTransferSchema } from "@/lib/validations";
import { callbackTransfer, handoverCall } from "@/lib/routing/routing.engine";
import { withIdempotency } from "@/lib/services/idempotency.service";
import { audit } from "@/lib/services/audit.service";
import { badRequest, forbidden, notFound } from "@/lib/data/types";
import { currentAgentId } from "@/lib/routing/transfer-rules";
import type { Call, CallSession } from "@/types";

const STAFF = ["admin", "crm_desk", "manager"];

/**
 * Transfer a live call by call-back (2026-11-27): TeleCRM rings the colleague's mobile, then the
 * client, and records the transfer when the client answers. See docs/exotel-integration.md §4.
 * Only the agent on the call, the CRM desk, a manager or an admin may do it. `result` is the
 * simulated outcome and is accepted for simulated calls only.
 */
export const POST = api(async (req) => {
  const { store, user } = await apiCtx("calls:transfer");
  const input = callbackTransferSchema.parse(await readJson(req));
  const call = await store.get<Call>("calls", input.call_id);
  if (!call) throw notFound("Call");
  if (!STAFF.includes(user.role) && currentAgentId(call) !== user.memberId) {
    throw forbidden("Only the agent on this call, the CRM desk, a manager or an admin can transfer it");
  }
  if (!call.is_simulated && input.result) throw badRequest("A result can only be chosen for simulated calls", { result: "Not for live calls" });
  const ctx = await engineCtx({ simulation: call.is_simulated });
  // a live inbound call goes over on the same call when the flow supports it (2026-11-30)
  const [session] = await store.list<CallSession>("call_sessions", { eq: { call_id: call.id }, limit: 1 });
  const sameCall = !call.is_simulated && call.direction === "inbound" && !!session && !call.ended_at && !!ctx.provider.sameCallTransfers?.();
  if (sameCall) {
    const res = await withIdempotency(store, ctx.provider.name, `handover:${user.id}:${input.idempotencyKey}`, () =>
      handoverCall(ctx, { callId: call.id, fromMemberId: user.memberId, toMemberId: input.to_member_id, departmentId: input.department_id }),
      { payload: input });
    await audit(store, user.memberId, "same_call_transfer", "call", call.id, { to: input.to_member_id, status: res.transfer.status });
    return ok({ transfer: res.transfer, callback: null, sameCall: true }, 201);
  }
  const res = await withIdempotency(store, ctx.provider.name, `callback-transfer:${user.id}:${input.idempotencyKey}`, () =>
    callbackTransfer(ctx, { callId: call.id, fromMemberId: user.memberId, toMemberId: input.to_member_id, departmentId: input.department_id, result: input.result }),
    { payload: input });
  await audit(store, user.memberId, "callback_transfer", "call", call.id, { to: input.to_member_id, callback_call_id: res.callback.id, status: res.transfer.status, simulated: call.is_simulated });
  return ok({ ...res, sameCall: false }, 201);
}, { limit: 30 });
