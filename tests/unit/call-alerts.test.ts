import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyDesktop, ringingFor, RING_EVERY_MS, RING_MAX_MS } from "@/lib/utils/alerts";

const call = (over: Partial<{ id: string; status: string; direction: string; routed_agent_id: string | null }> = {}) =>
  ({ id: "c1", status: "connecting", direction: "inbound", routed_agent_id: "m1", ...over });

describe("which calls ring for an agent (incoming-call pop-up and ringtone)", () => {
  it("rings for an inbound call being put through to this agent", () => {
    expect(ringingFor([call()], "m1").map((c) => c.id)).toEqual(["c1"]);
  });
  it("also rings for a caller on hold (hold queue rings this agent)", () => {
    expect(ringingFor([call({ status: "queued" })], "m1").map((c) => c.id)).toEqual(["c1"]);
  });
  it("does not ring for other agents, answered/ended calls, outbound calls or dismissed calls", () => {
    expect(ringingFor([call({ routed_agent_id: "m2" })], "m1")).toEqual([]);
    expect(ringingFor([call({ status: "answered" })], "m1")).toEqual([]);
    expect(ringingFor([call({ status: "completed" })], "m1")).toEqual([]);
    expect(ringingFor([call({ direction: "outbound" })], "m1")).toEqual([]);
    expect(ringingFor([call()], "m1", ["c1"])).toEqual([]);
  });
  it("never rings for a login without a team member, or before calls load", () => {
    expect(ringingFor([call({ routed_agent_id: null })], null)).toEqual([]);
    expect(ringingFor(undefined, "m1")).toEqual([]);
  });
  it("gives up ringing after a bounded time", () => {
    expect(RING_EVERY_MS).toBeGreaterThan(1500); // a burst lasts about 1.2 s
    expect(RING_MAX_MS).toBeLessThanOrEqual(120_000);
  });
});

describe("desktop notification", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (permission: string, { hidden = true, focus = false } = {}) => {
    const made: { title: string; opts: unknown }[] = [];
    class FakeNotification {
      static permission = permission;
      onclick: (() => void) | null = null;
      constructor(title: string, opts: unknown) { made.push({ title, opts }); }
      close() {}
    }
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("window", { Notification: FakeNotification, focus: () => {} });
    vi.stubGlobal("document", { hidden, hasFocus: () => focus });
    return made;
  };

  it("shows when allowed and the agent is in another tab or app", () => {
    const made = stub("granted");
    expect(notifyDesktop("You are getting a call: Mehta", { onlyWhenAway: true })).not.toBeNull();
    expect(made[0].title).toBe("You are getting a call: Mehta");
  });
  it("is skipped while the agent is looking at TeleCRM (the pop-up is enough)", () => {
    const made = stub("granted", { hidden: false, focus: true });
    expect(notifyDesktop("x", { onlyWhenAway: true })).toBeNull();
    expect(made).toHaveLength(0);
  });
  it("is never shown without permission, and never throws where notifications don't exist", () => {
    expect(stub("default").length).toBe(0);
    expect(notifyDesktop("x")).toBeNull();
    stub("denied");
    expect(notifyDesktop("x")).toBeNull();
    vi.unstubAllGlobals();
    vi.stubGlobal("window", {});
    expect(notifyDesktop("x")).toBeNull();
  });
});
