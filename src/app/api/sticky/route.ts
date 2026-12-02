import { api, ok } from "@/lib/utils/response";
import { apiCtx, param } from "@/lib/api/context";
import { stickyQuerySchema } from "@/lib/validations";
import { stickyFilter, stickyMap } from "@/lib/services/sticky-map.service";
import { getProvider } from "@/lib/telephony/provider.factory";

/**
 * Sticky agents right now (2026-12-02).
 *  ?client=<id>  that client's sticky agent per department (everyone may view clients);
 *  ?member=<id>  the clients that member is sticky agent for (agents: only themselves);
 *  ?mine=1       the signed-in member's own sticky clients;
 *  ?all=1        everyone's (admin, manager, CRM desk).
 */
export const GET = api(async (req) => {
  const { store, user } = await apiCtx();
  const q = stickyQuerySchema.parse({ client: param(req, "client"), member: param(req, "member"), mine: param(req, "mine"), all: param(req, "all") });
  return ok(await stickyMap(store, { now: new Date(), simulated: getProvider().isSimulation, ...stickyFilter(user, q) }));
}, { limit: 120 });
