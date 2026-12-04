import type { NextRequest } from "next/server";
import { api } from "@/lib/utils/response";
import { AppError } from "@/lib/data/types";
import { getStore } from "@/lib/data/store";
import { assertWebhook } from "@/lib/telephony/webhook";
import { withProviderEventLog } from "@/lib/services/provider-event.service";
import * as Flow from "@/lib/telephony/exotel.flow";
import { speakable } from "@/lib/utils/speech";
import { after } from "next/server";

/** How long the first step may take before answering "menu" (Exotel waits ~5 s). */
const START_BUDGET_MS = 4000;
/** The same for the menu (Gather). */
const STEP_BUDGET_MS = 4000;
/** The step's result, or null after STEP_BUDGET_MS (the work then finishes in the background). */
function inTime<T>(work: Promise<T>): Promise<T | null> {
  return Promise.race([work, new Promise<null>((res) => setTimeout(() => res(null), STEP_BUDGET_MS))]).then((r) => {
    if (r === null) after(() => work.then(() => undefined, () => undefined));
    return r;
  });
}

/**
 * Exotel call-flow applet URLs (see docs/exotel-integration.md for the flow to build):
 *   /api/exotel/flow/start      Passthru  -> text/plain {"select": "..."}  (Switchcase)
 *   /api/exotel/flow/gather     Gather    -> application/json gather settings
 *   /api/exotel/flow/input      Passthru  -> text/plain {"select": "..."}
 *   /api/exotel/flow/noinput    Passthru  -> text/plain {"select": "..."}  (Gather "no input" exit -> CRM desk)
 *   /api/exotel/flow/prompt     Greeting  -> text/plain text to speak
 *   /api/exotel/flow/connect    Connect   -> application/json destination numbers
 *   /api/exotel/flow/end        Passthru  -> text/plain {"select":"ended"}
 *   /api/exotel/flow/voicemail  Passthru  -> text/plain {"select":"ended"}
 *   /api/exotel/flow/redial     Passthru  -> 200 {"select":"dial"} when the call moved on to the next person, else 409 (2026-12-01)
 * Every URL carries ?token=<TELEPHONY_WEBHOOK_SECRET>. Exotel waits at most 5 s for
 * Gather/Connect, so these handlers do no work beyond the routing decision.
 */
const STEPS = ["start", "gather", "input", "noinput", "prompt", "say", "connect", "end", "voicemail", "redial"] as const;
type Step = (typeof STEPS)[number];
type Ctx = { params: Promise<{ step: string }> };

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function stepOf(ctx: Ctx): Promise<Step> {
  const { step } = await ctx.params;
  if (!(STEPS as readonly string[]).includes(step)) throw new AppError(404, "not_found", "Unknown flow step");
  return step as Step;
}

/** Exotel sends applet parameters as a query string (GET) or a form body (POST). */
async function paramsOf(req: NextRequest): Promise<URLSearchParams> {
  const q = new URL(req.url).searchParams;
  if (req.method !== "POST") return q;
  const type = req.headers.get("content-type") ?? "";
  const merged = new URLSearchParams(q);
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    for (const [k, v] of Object.entries(body)) if (v != null && typeof v !== "object") merged.set(k, String(v));
  } else {
    const form = await req.formData().catch(() => null);
    form?.forEach((v, k) => { if (typeof v === "string") merged.set(k, v); });
  }
  return merged;
}

const handle = api<Ctx>(async (req, routeCtx) => {
  const provider = assertWebhook(req);
  const step = await stepOf(routeCtx);
  const raw = await paramsOf(req);
  raw.delete("token"); // never store the secret in the event log
  const p = Flow.readParams(raw);
  const store = await getStore();
  const ctx = { store, provider, now: new Date() };
  const started = Date.now();

  // every step is logged with its time (2026-12-01): a step that hangs or is slow shows up in the
  // Vercel logs with the call id (no secrets: the token was removed above)
  return withProviderEventLog(store,
    { provider: provider.name, endpoint: `flow/${step}`, payload: p, eventId: null, providerCallId: p.CallSid ?? null },
    async () => {
      switch (step) {
        // the first step must answer within Exotel's ~5 s (2026-12-04: a slow shared database made
        // it take 5-24 s and Exotel dropped the call): after START_BUDGET_MS say "menu" and finish
        // setting the call up in the background; the Gather then finds or creates the call
        case "start": {
          const work = Flow.start(ctx, p);
          const r = await Promise.race([work, new Promise<null>((res) => setTimeout(() => res(null), START_BUDGET_MS))]);
          if (!r) {
            after(() => work.then(() => undefined, () => undefined));
            console.warn(`[exotel] flow/start ${p.CallSid ?? "-"} slow database: answered "menu" after ${START_BUDGET_MS} ms`);
            return { result: text(JSON.stringify({ select: "menu" })) };
          }
          return { result: text(JSON.stringify({ select: r.select })) };
        }
        // a key press / no key: after STEP_BUDGET_MS go on to connecting (the engine finishes in the
        // background and the connect step reads its result); "menu" if nothing was pressed and
        // the step was the key press itself
        case "input": case "noinput": {
          const work = Flow[step](ctx, p);
          const r = await inTime(work);
          if (!r) {
            const select = step === "input" && !Flow.cleanDigits(p.digits) ? "menu" : "dial";
            console.warn(`[exotel] flow/${step} ${p.CallSid ?? "-"} slow database: answered "${select}" after ${STEP_BUDGET_MS} ms`);
            return { result: text(JSON.stringify({ select })) };
          }
          return { result: text(JSON.stringify({ select: r.select })) };
        }
        case "end": case "voicemail": {
          const r = await Flow[step](ctx, p);
          return { result: text(JSON.stringify({ select: r.select })) };
        }
        // the menu must answer in time too: after STEP_BUDGET_MS the menu as text from the cached settings
        case "gather": {
          const work = Flow.gather(ctx, p);
          const r = await Promise.race([work, new Promise<null>((res) => setTimeout(() => res(null), STEP_BUDGET_MS))]);
          if (!r) {
            after(() => work.then(() => undefined, () => undefined));
            console.warn(`[exotel] flow/gather ${p.CallSid ?? "-"} slow database: answered the menu as text after ${STEP_BUDGET_MS} ms`);
            return { result: json(Flow.fallbackGather()) };
          }
          return { result: json(r) };
        }
        // the Greeting's words in the natural voice, played by a Gather (2026-12-04)
        case "say": {
          const r = await inTime(Flow.say(ctx, p));
          if (!r) console.warn(`[exotel] flow/say ${p.CallSid ?? "-"} slow database: "please stay on the line" after ${STEP_BUDGET_MS} ms`);
          return { result: json(r ?? Flow.fallbackSay()) };
        }
        // connecting: after STEP_BUDGET_MS ring the first available CRM desk member (from the team
        // list this server already has), rather than let Exotel drop the call
        case "connect": {
          const r = await inTime(Flow.connect(ctx, p));
          if (r) return { result: json(r) };
          console.warn(`[exotel] flow/connect ${p.CallSid ?? "-"} slow database: ringing the CRM desk after ${STEP_BUDGET_MS} ms`);
          return { result: json(await Flow.fallbackConnect(ctx)) };
        }
        case "prompt": return { result: text(speakable(await Flow.prompt(ctx, p))) };
        // 200 = ring the next person; anything else = done (the Passthru's other exit hangs up)
        case "redial": {
          const r = await Flow.redial(ctx, p);
          return { result: r.dial ? text(JSON.stringify({ select: "dial" })) : text(JSON.stringify({ select: "ended" }), 409) };
        }
      }
    }, { background: (work) => after(() => work.then(() => undefined, () => undefined)) }).finally(() => {
      const ms = Date.now() - started;
      (ms > 3000 ? console.warn : console.info)(`[exotel] flow/${step} ${p.CallSid ?? "-"} ${ms} ms`);
    });
}, { limit: 1200 });

export const GET = handle;
export const POST = handle;

/** Exotel checks dynamic Greeting URLs with HEAD first: same headers as GET, no side effects. */
export const HEAD = api<Ctx>(async (req, routeCtx) => {
  assertWebhook(req);
  const step = await stepOf(routeCtx);
  const type = step === "gather" || step === "say" || step === "connect" ? "application/json" : "text/plain; charset=utf-8";
  return new Response(null, { headers: { "content-type": type, "cache-control": "no-store" } });
}, { limit: 1200 });
