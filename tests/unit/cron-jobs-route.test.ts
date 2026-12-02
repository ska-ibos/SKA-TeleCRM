import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

/** /api/cron/jobs: the background jobs as a scheduled route on Vercel (2026-11-30). */
vi.mock("@/lib/jobs/background", () => ({ runJobsOnce: vi.fn(async () => ({ calls: { checked: 0, closed: 0 } })), logRun: vi.fn() }));

const call = async (auth?: string) => {
  const { GET } = await import("@/app/api/cron/jobs/route");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost/api/cron/jobs", { headers: auth ? { authorization: auth } : {} });
  return (GET as unknown as (r: Request, c: unknown) => Promise<Response>)(req, { params: Promise.resolve({}) });
};

describe("/api/cron/jobs", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("refuses without CRON_SECRET on the server, or with a wrong secret", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer x")).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "a-long-random-cron-secret-123");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong-secret-of-same-len-1")).status).toBe(401);
  });

  it("runs the jobs with the right secret", async () => {
    vi.stubEnv("CRON_SECRET", "a-long-random-cron-secret-123");
    const res = await call("Bearer a-long-random-cron-secret-123");
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain("closed");
  });

  it("vercel.json schedules the jobs every 2 minutes and keeps the daily maintenance; no legacy crons", () => {
    const cfg = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(cfg.crons).toBeUndefined();
    expect(cfg.schedules.jobs).toMatchObject({ path: "/api/cron/jobs", schedule: "*/2 * * * *" });
    expect(cfg.schedules.maintenance).toMatchObject({ path: "/api/cron/maintenance", requestMethod: "GET" });
  });
});
