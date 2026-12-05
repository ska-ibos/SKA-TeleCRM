import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { departmentCreateSchema, departmentMembersSchema, departmentSchema, uuid } from "@/lib/validations";
import { assertNotInMenu } from "@/lib/services/ivr-menu.service";
import { listDepartments, setDepartmentMembers } from "@/lib/services/team.service";
import { audit } from "@/lib/services/audit.service";

export const GET = api(async () => {
  const { store } = await apiCtx();
  return ok(await listDepartments(store));
});

/** Add a department (2026-12-05). It joins the phone menu when a key on the IVR Menu page points to it. */
export const POST = api(async (req) => {
  const { store, user } = await apiCtx("departments:write");
  const input = departmentCreateSchema.parse(await readJson(req));
  const d = await store.insert("departments", { ...input, kind: "department", ivr_key: null, is_active: true });
  await audit(store, user.memberId, "create", "department", (d as { id: string }).id, input);
  return ok(d, 201);
});

/** Rename / describe / switch off (= remove; kept for call history). A department the menu uses can't be switched off. */
export const PATCH = api(async (req) => {
  const { store, user } = await apiCtx("departments:write");
  const id = uuid.parse(param(req, "id"));
  const input = departmentSchema.partial().parse(await readJson(req));
  if (input.is_active === false) await assertNotInMenu(store, id);
  const d = await store.update("departments", id, input);
  await audit(store, user.memberId, "update", "department", id, input);
  return ok(d);
});

export const PUT = api(async (req) => {
  const { store, user } = await apiCtx("departments:write");
  const { department_id, member_ids } = departmentMembersSchema.parse(await readJson(req));
  await setDepartmentMembers(store, department_id, [...new Set(member_ids)], user.memberId);
  return ok(true);
});
