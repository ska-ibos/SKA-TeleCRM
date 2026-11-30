# Going live on Vercel

_Written 2026-11-30._ TeleCRM runs as a Vercel project in Mumbai (`bom1`, next to the Supabase database), on the team **SKA** (`single-key`). The office PC + quick tunnel setup ([local-testing-tunnel.md](local-testing-tunnel.md)) stays for testing.

## 1. Plan

Use **Vercel Pro**. The free Hobby plan is for non-commercial use only, and runs schedules at most every 15 minutes (with up to 15 minutes' delay), which is too slow for closing stuck calls and copying recordings.

## 2. Background jobs on Vercel

Vercel runs nothing between requests, so the in-process 3-minute loop (`src/lib/jobs/background.ts`) is off there (`jobSettings`: `VERCEL` set). Instead `vercel.json` has two **Vercel Schedules**:

| Schedule | When | Route | Does |
|---|---|---|---|
| `jobs` | every 2 min | `GET /api/cron/jobs` | `runJobsOnce`: close Exotel calls whose end was never reported, WhatsApp reminders (only if SendBuddy is set up; it is not), copy new recordings to Drive, transcribe them |
| `maintenance` | daily 02:00 IST (`30 20 * * *` UTC) | `GET /api/cron/maintenance` | the daily catch-all (unchanged; it was the old `crons` entry) |

Both routes are public URLs protected by `Authorization: Bearer <CRON_SECRET>` (`assertCron`), which Vercel sends itself when `CRON_SECRET` is set in the project. They are path targets, not private function targets: Next.js route handlers are always routable, and the private `schedule/v1beta` function trigger is not verified with Next.js. `/api/cron/jobs` may run up to 300 s (`maxDuration`). Runs are safe to overlap: every part claims its work. Check runs in the project's **Schedules** tab.

On a Hobby plan, the `jobs` schedule must be `*/15 * * * *` without `jitter`, or the deployment is rejected.

## 3. Environment variables (Project → Settings → Environment Variables, Production)

Copy from the office PC's `.env` (never commit it, never paste values in chat). On the project's Environment Variables page you can paste a whole `.env` file.

| Variable | Note |
|---|---|
| `APP_BASE_URL` | **The production address**, e.g. `https://telecrm.singlekeyadvisory.com` (no trailing slash). Exotel's links and the hold tone use it |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TELECRM_TENANT_SLUG` | Supabase (shared SKA OS database). Use a **new** service key (see 5) |
| `TELEPHONY_PROVIDER=exotel`, `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_SUBDOMAIN`, `EXOTEL_OPERATIONS_NUMBER`, `EXOTEL_FLOW_ID` | Exotel. Use a **new** API token (see 5) |
| `TELEPHONY_WEBHOOK_SECRET` | The `?token=` on Exotel's links. Use a **new** one (see 5) |
| `CRON_SECRET` | Random, 16+ characters. Vercel sends it to the scheduled routes |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON`, `GOOGLE_DRIVE_FOLDER_ID` | Recordings on Drive |
| `GEMINI_API_KEY`, `TRANSCRIPT_LANGUAGE` | Transcripts. On Google's free tier the call audio may be used by Google; turn on billing for this key for client calls |

Do **not** set `BACKGROUND_JOBS` or `DEMO_SESSION_SECRET` on Vercel. `SENDBUDDY_*` stays unset (decision 2026-11-30: no WhatsApp reminders).

## 4. Exotel

1. **Paid plan with KYC.** The trial only calls verified numbers, so real clients cannot get through.
2. After the first production deployment, replace the tunnel address with `APP_BASE_URL` in all **31** links of call flow 1374245 (19 before 2026-11-30) (same as when the tunnel changes) and change every `?token=` to the new `TELEPHONY_WEBHOOK_SECRET`.

## 5. Security before go-live

Some keys were seen during testing. Create new ones and use only the new ones on Vercel:
- Exotel: a new API key/token (then delete the old one).
- Supabase: a new service-role key (the shared SKA OS project: coordinate with SKA OS, which uses the same project).
- A new `TELEPHONY_WEBHOOK_SECRET` (any long random string) and `CRON_SECRET`.
- Delete the Drive key file `telecrm-*.json` from Downloads.

## 6. After going live: test calls

Incoming call through the menu; a missed call (callback reminder appears); a transfer (the client hears "connecting you to …"); the recording appears on the call page, on Drive and with a transcript within a few minutes; the **Schedules** tab shows `jobs` running every 2 minutes.
