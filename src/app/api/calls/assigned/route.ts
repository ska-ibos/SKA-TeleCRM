import { z } from "zod";
import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { callAssignUpdateSchema } from "@/lib/validations";
import { listAssignments, updateAssignment } from "@/lib/services/call-assignment.service";

/** Assigned calls (2026-11-30): ?box=to_me|by_me|all, ?status=open|done. PATCH marks one done / open again. */
const query = z.object({
  box: z.enum(["to_me", "by_me", "all"]).optional(),
  status: z.enum(["open", "done"]).optional(),
});

export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  const f = query.parse({ box: param(req, "box"), status: param(req, "status") });
  return ok(await listAssignments(store, user, f));
});

export const PATCH = api(async (req) => {
  const { store, user } = await apiCtx();
  return ok(await updateAssignment(store, user, callAssignUpdateSchema.parse(await readJson(req))));
}, { limit: 60 });
