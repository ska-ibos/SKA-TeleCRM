import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { noteSchema, uuid } from "@/lib/validations";
import { forbidden, notFound } from "@/lib/data/types";
import { audit } from "@/lib/services/audit.service";
import type { Call, Client, Note, TeamMember } from "@/types";
import { scopeFor } from "@/lib/services/access.service";
import { canSeeNote, createNote } from "@/lib/services/note.service";

export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  const scope = await scopeFor(store, user);
  const clientId = param(req, "client_id");
  const [notes, team, clients] = await Promise.all([
    store.list<Note>("notes", { eq: clientId ? { client_id: uuid.parse(clientId) } : undefined, order: { column: "created_at", ascending: false }, limit: 300 }),
    store.list<TeamMember>("team_members"), store.list<Client>("clients"),
  ]);
  // call-only notes (caller not a client yet) are visible to whoever may see that call
  const callIds = [...new Set(notes.filter((n) => !n.client_id && n.call_id).map((n) => n.call_id!))];
  const calls = new Map((await Promise.all(callIds.map((id) => store.get<Call>("calls", id)))).filter((c): c is Call => !!c).map((c) => [c.id, c]));
  const q = param(req, "q")?.toLowerCase();
  return ok(notes.filter((n) => canSeeNote(scope, n, calls) && (!q || n.body.toLowerCase().includes(q))).map((n) => ({
    ...n, author_name: team.find((m) => m.id === n.author_id)?.full_name ?? "System",
    client_name: clients.find((c) => c.id === n.client_id)?.name ?? null,
    caller: !n.client_id && n.call_id ? calls.get(n.call_id)?.from_number ?? null : null,
  })));
});

export const POST = api(async (req) => {
  const { store, user } = await apiCtx();
  const input = noteSchema.parse(await readJson(req));
  return ok(await createNote(store, input, user), 201);
});

export const DELETE = api(async (req) => {
  const { store, user } = await apiCtx();
  const id = uuid.parse(param(req, "id"));
  const note = await store.get<Note>("notes", id);
  if (!note) throw notFound("Note");
  if (user.role !== "admin" && note.author_id !== user.memberId) throw forbidden("Only the author or an admin can delete this note");
  await store.remove("notes", id);
  await audit(store, user.memberId, "delete", "note", id);
  return ok(true);
});
