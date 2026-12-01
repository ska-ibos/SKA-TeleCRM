import { z } from "zod";
import { api, ok } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { pickPhones, suggestPhones } from "@/lib/services/phone-suggest.service";
import { scopeFor } from "@/lib/services/access.service";

/**
 * Phone numbers to pick from (reminder form, 2026-11-30): ?q= searches clients by name, company
 * or 3+ digits; ?client_id= lists that client's numbers; with neither, recent callers.
 * ?source=missed|clients (2026-12-01): the two tabs of the reminder form's picker (pickPhones).
 */
const query = z.object({
  q: z.string().trim().max(50).optional(),
  client_id: z.uuid().optional(),
  source: z.enum(["missed", "clients"]).optional(),
});

export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  const f = query.parse({ q: param(req, "q"), client_id: param(req, "client_id"), source: param(req, "source") });
  if (f.source) return ok(await pickPhones(store, await scopeFor(store, user), { source: f.source, q: f.q }));
  return ok(await suggestPhones(store, { q: f.q, clientId: f.client_id }));
}, { limit: 120 });
