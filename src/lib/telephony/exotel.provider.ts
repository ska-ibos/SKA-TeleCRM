import type { OutboundRequest, ProviderCallStatus, TelephonyProvider } from "./provider.interface";
import { ProviderNotConfiguredError } from "./provider.interface";
import { AppError } from "../data/types";
import { webhookUrl } from "./webhook";

/**
 * Exotel adapter (PSTN plan: agents answer on their own mobiles).
 *
 * Inbound calls are driven by the Exotel call flow (App Bazaar): Exotel calls our
 * /api/exotel/flow/* endpoints and the Connect applet rings whichever number we return.
 * So `dialAgent` has nothing to send - the Connect applet fetches the agent's number.
 *
 * Outbound click-to-call uses "Connect Two Numbers":
 *   POST https://<subdomain>/v1/Accounts/<sid>/Calls/connect.json   (HTTP Basic: API key / token)
 *   From = agent mobile (rung first), To = client, CallerId = ExoPhone,
 *   StatusCallback -> /api/exotel/status (answered + terminal events, JSON).
 * https://developer.exotel.com/docs/voice-v1/api-reference/connect-two-numbers
 *
 * Client-first transfers (2026-11-30) use "Connect a number to a call flow": the same endpoint
 * with Url = the call flow (EXOTEL_FLOW_ID) instead of To. Exotel rings the client, then runs the
 * flow, whose steps see an outbound call and answer with "connecting you to <colleague>" and the
 * colleague's number (see exotel.flow.ts).
 */
/** EXOTEL_FLOW_ID: the numeric id of the call flow (App Bazaar → the flow's edit link /flows/edit/<id>). */
export function exotelFlowId(env: Record<string, string | undefined> = process.env): string | null {
  const id = env.EXOTEL_FLOW_ID?.trim();
  return id && /^\d{1,12}$/.test(id) ? id : null;
}

export class ExotelProvider implements TelephonyProvider {
  readonly name = "exotel" as const;
  readonly isSimulation = false;

  private env() {
    const e = process.env;
    return {
      sid: e.EXOTEL_ACCOUNT_SID?.trim(), key: e.EXOTEL_API_KEY?.trim(), token: e.EXOTEL_API_TOKEN?.trim(),
      // api.exotel.com (Singapore) or api.in.exotel.com (Mumbai); a full https URL is tolerated
      host: e.EXOTEL_SUBDOMAIN?.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
      callerId: e.EXOTEL_OPERATIONS_NUMBER?.trim(),
    };
  }

  isConfigured() {
    const c = this.env();
    return Boolean(c.sid && c.key && c.token && c.host && c.callerId);
  }

  clientFirstTransfers() {
    return this.isConfigured() && exotelFlowId() !== null;
  }

  /**
   * Same-call transfer (2026-11-30): turn on with EXOTEL_SAME_CALL_TRANSFER=on only once the call
   * flow has the Greeting + Connect boxes after its "end" Passthrus (docs/exotel-integration.md §4).
   */
  sameCallTransfers() {
    return this.isConfigured() && process.env.EXOTEL_SAME_CALL_TRANSFER?.trim().toLowerCase() === "on";
  }

  /**
   * Call details: GET /v1/Accounts/<sid>/Calls/<CallSid>.json. Used to close calls whose end
   * Exotel never reported to the flow (e.g. the caller hung up while an agent was ringing).
   * Returns null when Exotel does not know the call or cannot be reached (it is tried again later).
   */
  async callStatus(providerCallId: string): Promise<ProviderCallStatus | null> {
    const c = this.env();
    if (!this.isConfigured() || !/^[A-Za-z0-9_-]{6,80}$/.test(providerCallId)) return null;
    try {
      const res = await fetch(`https://${c.host}/v1/Accounts/${encodeURIComponent(c.sid!)}/Calls/${encodeURIComponent(providerCallId)}.json`, {
        headers: { authorization: `Basic ${Buffer.from(`${c.key}:${c.token}`).toString("base64")}`, accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const j = safeJson(await res.text()) as { Call?: { Status?: string; Duration?: string | number; RecordingUrl?: string | null; EndTime?: string | null } } | null;
      const call = j?.Call;
      if (!call?.Status) return null;
      const recording = typeof call.RecordingUrl === "string" && /^https:\/\//.test(call.RecordingUrl) ? call.RecordingUrl : null;
      // EndTime is "2026-11-30 11:20:05" in the account's time zone (IST)
      const end = call.EndTime && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(call.EndTime) ? new Date(`${call.EndTime.replace(" ", "T")}+05:30`) : null;
      return {
        status: String(call.Status).toLowerCase(), durationSec: Math.max(0, Number(call.Duration) || 0),
        recordingUrl: recording, endedAt: end && Number.isFinite(end.getTime()) ? end.toISOString() : null,
      };
    } catch {
      return null;
    }
  }

  /** Inbound: the Connect applet asks /api/exotel/flow/connect for the number, so nothing is sent here. */
  async dialAgent(): Promise<{ providerRef: string | null }> {
    return { providerRef: null };
  }

  /**
   * No transfer API on the PSTN plan: the agent transfers on the handset and records the
   * outcome in TeleCRM (/api/call/transfer with `result`), which is what seeds the sticky agent.
   */
  async transfer(): Promise<{ providerRef: string | null }> {
    return { providerRef: null };
  }

  async placeOutbound({ callId, agent, to, clientFirst }: OutboundRequest): Promise<{ providerCallId: string | null }> {
    const c = this.env();
    if (!this.isConfigured()) throw new ProviderNotConfiguredError("Exotel");
    if (!agent.phone) throw new AppError(400, "agent_phone_missing", `${agent.full_name} has no mobile number in TeleCRM`);
    const flowId = clientFirst ? exotelFlowId() : null;
    if (clientFirst && !flowId) throw new AppError(500, "config", "EXOTEL_FLOW_ID is not set: it is needed to ring the client first");

    const body = new URLSearchParams({
      // client first: ring the client, then run the call flow (which rings the agent and records)
      ...(flowId
        ? { From: to, CallerId: c.callerId!, Url: `http://my.exotel.com/${encodeURIComponent(c.sid!)}/exoml/start_voice/${flowId}`, CallType: "trans" }
        : { From: agent.phone, To: to, CallerId: c.callerId!, Record: "true", RecordingChannels: "dual" }),
      TimeOut: "30",
      CustomField: callId, // echoed back on the status callback, so we can match the call before we know its Sid
      StatusCallback: webhookUrl("/api/exotel/status"),
      // Two-number calls also report "answered" (the client picked up). A call into the flow
      // is refused with "Invalid 'StatusCallbackEvents' specified" (live, 2026-11-30), so it
      // gets Exotel's default: the end of the call only (the flow's own steps report the rest).
      ...(!flowId && { "StatusCallbackEvents[0]": "terminal", "StatusCallbackEvents[1]": "answered" }),
      StatusCallbackContentType: "application/json",
    });
    let res: Response;
    try {
      res = await fetch(`https://${c.host}/v1/Accounts/${encodeURIComponent(c.sid!)}/Calls/connect.json`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${c.key}:${c.token}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new AppError(502, "provider_unreachable", `Exotel could not be reached: ${(e as Error).message}`);
    }
    const text = await res.text();
    const json = safeJson(text) as { Call?: { Sid?: string }; RestException?: { Message?: string } } | null;
    if (!res.ok) {
      // e.g. 403 "Your account is not yet KYC compliant" on trial accounts
      const msg = json?.RestException?.Message ?? (/<Message>([^<]+)<\/Message>/.exec(text)?.[1]) ?? `HTTP ${res.status}`;
      throw new AppError(502, "provider_rejected", `Exotel refused the call: ${msg}`);
    }
    const sid = json?.Call?.Sid ?? /<Sid>([^<]+)<\/Sid>/.exec(text)?.[1] ?? null;
    if (!sid) throw new AppError(502, "provider_bad_response", "Exotel accepted the request but returned no call id");
    return { providerCallId: sid };
  }
}

const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };
