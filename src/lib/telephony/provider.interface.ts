import type { TeamMember } from "@/types";

export interface DialRequest { callId: string; agent: TeamMember; reason: string }
/**
 * `clientFirst` (transfers, 2026-11-30): ring the client first and run the call flow, which says
 * "connecting you to <agent>" and then rings `agent`. Only when `clientFirstTransfers()` is true.
 */
export interface OutboundRequest { callId: string; agent: TeamMember; to: string; clientFirst?: boolean }
export interface TransferRequest { callId: string; from: TeamMember | null; to: TeamMember }

/** Provider-agnostic telephony contract. The routing engine only talks to this. */
export interface TelephonyProvider {
  readonly name: "simulation" | "exotel";
  readonly isSimulation: boolean;
  isConfigured(): boolean;
  /** Ring an agent. Outcome arrives later through a status callback (engine.handleDialResult). */
  dialAgent(req: DialRequest): Promise<{ providerRef: string | null }>;
  placeOutbound(req: OutboundRequest): Promise<{ providerCallId: string | null }>;
  transfer(req: TransferRequest): Promise<{ providerRef: string | null }>;
  /** True when a transfer can ring the client first with an announcement (Exotel with EXOTEL_FLOW_ID). */
  clientFirstTransfers?(): boolean;
  /** True when a live inbound call can be transferred on the same call (EXOTEL_SAME_CALL_TRANSFER=on, flow boxes in place). */
  sameCallTransfers?(): boolean;
  /** The provider's view of a call (2026-11-30): used to close calls whose end was never reported. */
  callStatus?(providerCallId: string): Promise<ProviderCallStatus | null>;
}

/** Lower-case status ("completed", "no-answer", "busy", "failed", "canceled", "in-progress", "ringing", "queued"). */
export interface ProviderCallStatus { status: string; durationSec: number; recordingUrl: string | null; endedAt: string | null }

export class ProviderNotConfiguredError extends Error {
  constructor(provider: string) {
    super(`${provider} is not configured. Add credentials in environment variables or use TELEPHONY_PROVIDER=simulation.`);
  }
}
