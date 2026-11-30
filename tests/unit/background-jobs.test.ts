import { describe, expect, it } from "vitest";
import { jobSettings, runJobsOnce, runSoon, startBackgroundJobs } from "@/lib/jobs/background";

/** In-process background jobs: Drive copy + transcripts without an outside scheduler (2026-11-27). */
describe("background jobs", () => {
  it("run on the office server every 3 minutes by default; off on Vercel, in tests or when switched off", () => {
    expect(jobSettings({})).toEqual({ on: true, minutes: 3 });
    expect(jobSettings({ BACKGROUND_JOBS_MINUTES: "10" }).minutes).toBe(10);
    expect(jobSettings({ BACKGROUND_JOBS_MINUTES: "0" }).minutes).toBe(1);
    expect(jobSettings({ BACKGROUND_JOBS_MINUTES: "999" }).minutes).toBe(60);
    expect(jobSettings({ BACKGROUND_JOBS_MINUTES: "soon" }).minutes).toBe(3);
    expect(jobSettings({ VERCEL: "1" }).on).toBe(false);
    expect(jobSettings({ BACKGROUND_JOBS: "OFF" }).on).toBe(false);
    expect(jobSettings({ NODE_ENV: "test" }).on).toBe(false);
  });

  it("do not start in tests, so runSoon is a no-op", () => {
    expect(startBackgroundJobs({ NODE_ENV: "test" })).toMatchObject({ started: false, on: false });
    expect(runSoon(10)).toBe(false);
  });

  it("copy to Drive before transcribing, skip what is not set up, keep going after a failure, and never overlap", async () => {
    const order: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const first = runJobsOnce({
      drive: true, transcripts: true,
      closeCalls: async () => { order.push("calls"); return { checked: 1, closed: 1 }; },
      whatsapp: true, sendReminders: async () => { order.push("whatsapp"); return { sent: 2, failed: 0, skipped: 0 }; },
      archive: async () => { order.push("archive"); await slow; throw new Error("Drive down"); },
      transcribe: async () => { order.push("transcribe"); return { done: 1 }; },
    });
    expect(await runJobsOnce({ drive: true, archive: async () => order.push("second") })).toEqual({ skipped: "already running" });
    release();
    expect(await first).toEqual({ calls: { checked: 1, closed: 1 }, reminders: { sent: 2, failed: 0, skipped: 0 }, recordings: { error: "Drive down" }, transcripts: { done: 1 } });
    expect(order).toEqual(["calls", "whatsapp", "archive", "transcribe"]);
    // in tests the line is simulated, so there are no Exotel calls to check
    expect(await runJobsOnce({ drive: false, transcripts: false, whatsapp: false })).toEqual({ calls: { skipped: "not on Exotel" } });
  });
});
