import { z } from "zod";
import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { callAssignSeenSchema, callAssignUpdateSchema } from "@/lib/validations";
import { assignmentRecords, listAssignments, markAssignmentsSeen, updateAssignment } from "@/lib/services/call-assignment.service";
import { transcriptsEnabled } from "@/lib/transcription/groq";
import { uuid } from "@/lib/validations";

/**
 * Assigned calls (2026-11-30): ?box=to_me|by_me|all, ?status=open|done, ?unseen=1 (completed, the
 * assigner has not seen the notice, 2026-12-01). PATCH marks one done / open again. POST {ids}
 * marks "completed" notices as seen.
 */
const query = z.object({
  box: z.enum(["to_me", "by_me", "all"]).optional(),
  status: z.enum(["open", "done"]).optional(),
  unseen: z.enum(["1"]).optional(),
});

export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  // ?records=<assignment id>: the caller's calls, recordings, transcripts and notes (2026-12-01)
  const records = param(req, "records");
  if (records) return ok({ ...(await assignmentRecords(store, user, uuid.parse(records))), transcripts: transcriptsEnabled() });
  const f = query.parse({ box: param(req, "box"), status: param(req, "status"), unseen: param(req, "unseen") });
  return ok(await listAssignments(store, user, { box: f.box, status: f.status, unseen: f.unseen === "1" }));
});

export const PATCH = api(async (req) => {
  const { store, user } = await apiCtx();
  return ok(await updateAssignment(store, user, callAssignUpdateSchema.parse(await readJson(req))));
}, { limit: 60 });

export const POST = api(async (req) => {
  const { store, user } = await apiCtx();
  return ok(await markAssignmentsSeen(store, user, callAssignSeenSchema.parse(await readJson(req)).ids));
}, { limit: 60 });
