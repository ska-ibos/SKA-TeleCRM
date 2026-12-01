import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx } from "@/lib/api/context";
import { callAssignSchema } from "@/lib/validations";
import { assignCall } from "@/lib/services/call-assignment.service";
import { scopeFor } from "@/lib/services/access.service";

/**
 * Assign a call to a colleague with a note (2026-11-30). Anyone who may open the call can do it;
 * the colleague then sees it under Assigned calls, with its recording and transcript.
 */
export const POST = api(async (req) => {
  const { store, user } = await apiCtx();
  const input = callAssignSchema.parse(await readJson(req));
  return ok(await assignCall(store, user, await scopeFor(store, user), input), 201);
}, { limit: 60 });
