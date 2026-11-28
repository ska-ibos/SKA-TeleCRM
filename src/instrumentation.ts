/**
 * Runs once when the Next.js server starts. Starts TeleCRM's background jobs (Drive copy of
 * call recordings + transcripts) in the Node.js runtime; see src/lib/jobs/background.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startBackgroundJobs } = await import("./lib/jobs/background");
    startBackgroundJobs();
  }
}
