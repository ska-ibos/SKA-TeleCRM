import { z } from "zod";
import { api, ok } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { suggestPhones } from "@/lib/services/phone-suggest.service";

/**
 * Phone numbers to pick from (reminder form, 2026-11-30): ?q= searches clients by name, company
 * or 3+ digits; ?client_id= lists that client's numbers; with neither, recent callers.
 */
const query = z.object({
  q: z.string().trim().max(50).optional(),
  client_id: z.uuid().optional(),
});

export const GET = api(async (req) => {
  const { store } = await apiCtx();
  const f = query.parse({ q: param(req, "q"), client_id: param(req, "client_id") });
  return ok(await suggestPhones(store, { q: f.q, clientId: f.client_id }));
}, { limit: 120 });
