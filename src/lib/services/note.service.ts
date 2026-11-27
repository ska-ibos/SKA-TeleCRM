import type { z } from "zod";
import type { Store } from "../data/types";
import { badRequest, notFound } from "../data/types";
import type { Call, Note, SessionUser } from "@/types";
import type { noteSchema } from "../validations";
import { audit } from "./audit.service";
import { canSeeCall, canSeeClient, scopeFor } from "./access.service";

/**
 * Save a note on a client and/or one call (the screen-pop and the call page write call notes).
 * Validation beyond the Zod schema:
 *  - a given client must exist and be visible to the user;
 *  - a given call must exist and be visible to the user; if it is linked to a client, the note
 *    goes to that client (and an explicit different client is rejected);
 *  - a call whose caller is not a client yet gets a call-only note; `linkCallToClient` moves it
 *    onto the client later (migration 20261126000001 lets tc_notes.client_id be empty).
 */
export async function createNote(store: Store, input: z.infer<typeof noteSchema>, user: SessionUser): Promise<Note> {
  const scope = await scopeFor(store, user);
  let clientId = input.client_id ?? null;
  if (clientId && (!canSeeClient(scope, clientId) || !(await store.get("clients", clientId)))) throw notFound("Client");
  if (input.call_id) {
    const call = await store.get<Call>("calls", input.call_id);
    if (!call || (!canSeeCall(scope, call) && !(call.client_id && canSeeClient(scope, call.client_id)))) throw notFound("Call");
    if (clientId && call.client_id && call.client_id !== clientId) {
      throw badRequest("This call belongs to another client", { call_id: "This call belongs to another client" });
    }
    clientId = clientId ?? call.client_id ?? null;
  }
  if (!clientId && !input.call_id) throw badRequest("A note needs a client or a call", { client_id: "A note needs a client or a call" });
  const note = await store.insert<Note>("notes", { client_id: clientId, call_id: input.call_id ?? null, body: input.body, author_id: user.memberId });
  await audit(store, user.memberId, "create", "note", note.id, { client_id: clientId, call_id: input.call_id ?? null });
  return note;
}

/** Who may read a note: its client's readers, or (call-only notes) whoever may see the call. */
export function canSeeNote(scope: Awaited<ReturnType<typeof scopeFor>>, note: Pick<Note, "client_id" | "call_id">, calls: Map<string, Call>): boolean {
  if (note.client_id) return canSeeClient(scope, note.client_id);
  const call = note.call_id ? calls.get(note.call_id) : undefined;
  return Boolean(call && canSeeCall(scope, call));
}

/** After a caller is linked to a client: their call-only notes move onto that client. */
export async function attachCallNotes(store: Store, callIds: string[], clientId: string): Promise<number> {
  let moved = 0;
  for (const callId of callIds) {
    for (const n of await store.list<Note>("notes", { eq: { call_id: callId } })) {
      if (n.client_id) continue;
      await store.update("notes", n.id, { client_id: clientId });
      moved++;
    }
  }
  return moved;
}
