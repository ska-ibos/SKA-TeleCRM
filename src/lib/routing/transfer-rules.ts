import type { Call } from "@/types";

/**
 * When a call may be handed over with "Call back from colleague" (2026-11-28).
 *
 * Exotel tells TeleCRM nothing between ringing the agent (flow/connect) and the end of the call
 * (flow/end), so during the conversation an Exotel call still reads "connecting" and has no
 * answered_at. A call that is put through to an agent and has not ended therefore counts as live
 * and may be transferred; so may any call that was answered (also after it ended).
 */
const LIVE_STATUSES: readonly Call["status"][] = ["connecting", "queued", "answered"];

/** The agent the call is with now (or ringing): answered agent first, else the routed one. */
export const currentAgentId = (c: Pick<Call, "answered_agent_id" | "routed_agent_id">) => c.answered_agent_id ?? c.routed_agent_id ?? null;

/** Put through to an agent and not ended: what the dashboard shows as "On a call now". */
export const isOngoing = (c: Pick<Call, "status" | "ended_at" | "answered_agent_id" | "routed_agent_id">) =>
  !c.ended_at && LIVE_STATUSES.includes(c.status) && currentAgentId(c) !== null;

export function canCallbackTransfer(c: Pick<Call, "status" | "ended_at" | "answered_at" | "answered_agent_id" | "routed_agent_id">): boolean {
  if (c.status === "failed") return false;
  return c.answered_at != null || isOngoing(c);
}
