import { describe, expect, it } from "vitest";
import * as E from "@/lib/routing/routing.engine";
import { routingConfigSchema } from "@/lib/validations";
import { DEFAULT_REDIRECTING_PROMPT, DEFAULT_ROUTING_CONFIG } from "@/lib/constants";
import { MON_11AM, setPrompts, setup } from "../helpers";
import type { Call, Department } from "@/types";

/** "Drashti is busy -> the caller is told before the call goes to the CRM desk" (2026-11-27). */
describe("busy / redirected announcement", () => {
  it("tells the caller when the extension they dialled is busy, then rings the CRM desk", async () => {
    const t = await setup();
    await t.store.update("team_members", t.member("Komal").id, { extension: "205", status: "busy" });
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "205");
    expect(r).toMatchObject({ action: "dial", agent: { name: "Jinofer" } });
    // then who the call goes to, even without an extension (2026-12-01)
    // busy = on another call (2026-12-04: the caller is told what happened)
    expect(r.prompt).toBe("Komal अभी दूसरी कॉल पर व्यस्त हैं। आपकी कॉल ट्रांसफ़र की जा रही है। कृपया लाइन पर बने रहिए। आपको Jinofer से जोड़ा जा रहा है।");
    expect(r.trail.at(-1)).toContain("caller told Komal is not available");
  });

  it("is followed by the connecting announcement when the CRM desk member has an extension", async () => {
    const t = await setup();
    await t.store.update("team_members", t.member("Komal").id, { extension: "205", status: "offline" });
    await t.store.update("team_members", t.member("Jinofer").id, { extension: "14" });
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "205");
    expect(r.prompt).toMatch(/^Komal abhi uplabdh nahi hain.*Aapko Jinofer se connect.*extension 1 4/);
  });

  it("is said in English on an English call", async () => {
    const t = await setup({ defaultLanguage: true }); // English first
    await t.store.update("team_members", t.member("Komal").id, { extension: "205", status: "busy" });
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s.callId, "205");
    expect(r.prompt).toBe("Komal is busy on another call. Your call is being transferred. Please stay on the line. We are connecting you to Jinofer.");
  });

  it("is said when the caller accepts a sticky agent who has gone busy", async () => {
    const t = await setup();
    const gst = (await t.store.list<Department>("departments", { eq: { ivr_key: 6 } }))[0];
    await t.store.insert<Call>("calls", {
      direction: "inbound", client_id: t.client.id, from_number: t.phone, to_number: "OPERATIONS", status: "completed", department_id: gst.id,
      answered_agent_id: t.member("Hiren").id, routed_agent_id: t.member("Hiren").id, is_simulated: true, provider: "simulation",
      started_at: new Date(MON_11AM.getTime() - 3600_000).toISOString(), answered_at: new Date(MON_11AM.getTime() - 3590_000).toISOString(),
    });
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect((await E.handleInput(t.ctx(MON_11AM), s.callId, "6")).action).toBe("gather_sticky");
    await t.store.update("team_members", t.member("Hiren").id, { status: "busy" }); // went busy meanwhile
    const r = await E.handleStickyChoice(t.ctx(MON_11AM), s.callId, "1");
    expect(r).toMatchObject({ action: "dial", agent: { name: "Jinofer" } });
    expect(r.prompt).toContain("Hiren अभी दूसरी कॉल पर व्यस्त हैं।");
  });

  it("is not said for a normal CRM-desk call, or when the message is left empty", async () => {
    const t = await setup();
    const s = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    expect((await E.handleInput(t.ctx(MON_11AM), s.callId, "1")).prompt).toBeUndefined();

    await setPrompts(t.store, { redirecting: "" });
    await t.store.update("team_members", t.member("Komal").id, { extension: "205", status: "busy" });
    const s2 = await E.startInbound(t.ctx(MON_11AM), { from: t.phone });
    const r = await E.handleInput(t.ctx(MON_11AM), s2.callId, "205");
    expect(r.action).toBe("dial");
    expect(r.prompt).toBeUndefined();
  });

  it("validates the message: only {name}, at most 300 characters, empty allowed; older settings get the default", () => {
    const ok = (redirecting: string) => routingConfigSchema.safeParse({ ...DEFAULT_ROUTING_CONFIG, prompts: { ...DEFAULT_ROUTING_CONFIG.prompts, redirecting } }).success;
    expect(ok("{name} is busy, redirecting you.")).toBe(true);
    expect(ok("")).toBe(true);
    expect(ok("{agent} is busy.")).toBe(false);
    expect(ok("x".repeat(301))).toBe(false);
    const { redirecting: _r, redirecting_en: _e, ...old } = DEFAULT_ROUTING_CONFIG.prompts;
    const parsed = routingConfigSchema.parse({ ...DEFAULT_ROUTING_CONFIG, prompts: old }).prompts;
    expect(parsed.redirecting).toBe(DEFAULT_REDIRECTING_PROMPT);
    expect(parsed.redirecting_en).toContain("redirected");
  });

  it("fills the name and stays silent without one", () => {
    expect(E.redirectPrompt("{name} is busy.", "Drashti")).toBe("Drashti is busy.");
    expect(E.redirectPrompt("{name} is busy.", null)).toBeUndefined();
    expect(E.redirectPrompt("  ", "Drashti")).toBeUndefined();
  });
});
