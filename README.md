# SKA TeleCRM — Single Key Advisory Pvt. Ltd.

Operations CRM with a smart call-routing engine: Operations IVR, extensions, CRM desk, missed-call callback, per-department sticky agents (3-day), after-hours voicemail, transfers, reminders, reports and audit. **Operations only — no Sales features.**

Telephony runs in **simulation mode** by default. Set `TELEPHONY_PROVIDER=exotel` plus the Exotel variables for real calls — see [docs/exotel-integration.md](docs/exotel-integration.md) for the server settings and the call flow to build in Exotel.

> **New session or new chat?** Read **Current status** below first, then the doc for the area you're working on. Project working rules (document every change, validate every input, shared-database rules) are in [AGENTS.md](AGENTS.md).

## Current status

_Last updated: 2026-11-27. Keep this section accurate with every change._

**Branch:** `claude/exotel-live-integration` holds all work since the initial commit and is **not merged into `main`** yet.

### Built
| Area | State |
|---|---|
| Operations IVR + routing engine (extensions, keys 1–9, sticky agent, missed-call callback, fallbacks, after hours, voicemail) | Done, tested (`tests/routing`) |
| Exotel live calls: inbound call flow, click-to-call, status callbacks, handset transfers recorded in TeleCRM | Code done. **Not tested on a real Exotel account yet** |
| How agents get calls | Exotel rings the agent's **own mobile** (number on the Team page). TeleCRM shows a screen-pop with the caller's CRM record (`IncomingCallScreen`) while it rings and during the call. The pop-up has a **Call note** box (`CallNoteBox`, added 2026-11-25) that saves a note tied to that call and client. Ctrl+Enter saves. `note.service.ts` rejects a note pointing at another client's call. Unknown callers must be linked to a client first. Once the call ends the pop-up closes; notes can still be added on the call's page. Click-to-call rings the agent first, then the client |
| CRM: clients (read from SKA OS), call history, notes, tags, reminders, reports, audit, roles | Done |
| WhatsApp reminders (SendBuddy) | Code done; needs `SENDBUDDY_*` and a 5-minute schedule ([doc](docs/whatsapp-reminders.md)) |
| **Recordings to Google Drive** (`Client / Agent / Date`), Drive only | **Configured and working (2026-11-26).** Service account `telecrm-recordings@telecrm-515905.iam.gserviceaccount.com` (Google Cloud project `telecrm-515905`; key creation was allowed for that project by the Workspace org-policy admin). Shared Drive id `0AN2AhXaZ3BYOUk9PVA`; both values are in local `.env`. The first 3 test recordings were copied. **No automatic schedule yet:** copies run only when `/api/recordings/archive` or the daily maintenance job is called ([doc](docs/recordings-google-drive.md) §3). Fixed: a new folder that Drive search doesn't list yet no longer fails the copy |
| Office hours | Settings → Routing (admin): days, opens/closes, time zone. Default Mon–Sat 10:00–19:00 Asia/Kolkata. Outside them callers hear the after-hours message and get a callback reminder |
| **Language choice** (2026-11-26) | Calls start in **English**: welcome, recording notice, then "Hindi mein baat karne ke liye 0 dabaiye", then the English menu. Key 0 switches the menu and the rest of the call to Hindi; any other key carries on in English. Main language, the choice line and every message in both languages: Settings → What callers hear. No Exotel change needed ([doc](docs/operations-ivr.md#language-english-first-0-for-hindi-2026-11-26)) |
| Fix (2026-11-26) | Settings, Team and Reminders pages crashed with "Functions cannot be passed directly to Client Components": the tab icons were passed as components from server pages. They are now passed as elements (`UrlTabs`) |
| **Live reminders** (2026-11-26) | Reminders & Notes refreshes itself, groups reminders into Overdue / Today / Upcoming, shows a red overdue count in the menu, and pops up an alert (chime, optional desktop notification) when a callback falls due. **Call now** on a reminder rings the agent's mobile, then the client; the reminder closes itself when the client answers. Migration `20261126000002_telecrm_reminder_callback` applied 2026-11-26 ([doc](docs/reminders.md)) |
| **Incoming-call alert** (2026-11-27) | When a call is put through to an agent, the pop-up says **"You are getting a call"** and plays a **ringtone** (repeats every 3 s while it rings, stops when answered, dismissed or muted with the speaker button, gives up after 60 s). If the agent is in another tab or app and allowed desktop alerts (**Enable alerts** in the top bar), Windows shows a notification with the caller's name. Browsers only play sound after the agent has clicked on TeleCRM once since opening it. Code: `src/lib/utils/alerts.ts`, `IncomingCallScreen.tsx`. Tests: `tests/unit/call-alerts.test.ts` |
| **Busy → "your call is being redirected"** (2026-11-27) | When the extension, sticky agent or key-2 agent the caller asked for is Busy/Offline in TeleCRM, the caller hears "{name} is not available right now, so your call is being redirected…" (English or Hindi, editable in Settings) before the CRM desk rings. Not possible when the mobile just rings out (Exotel retries silently) ([doc](docs/operations-ivr.md#busy-or-offline-your-call-is-being-redirected-2026-11-27)). Tests: `tests/routing/busy-redirect.test.ts` |
| **Hold queue + hold music** (2026-11-27) | When nobody on the CRM desk is free, the caller hears the *On hold* message ("All our team members are on other calls… please stay on the line") instead of going straight to voicemail. TeleCRM then keeps ringing the desk members in turn, including Busy ones (they may be finishing another call; Offline ones are never rung), with **hold music**, until someone answers or the **longest hold** runs out (default 120 s). After that the call goes to voicemail with a callback reminder. The music plays to the caller whenever a phone rings: Exotel's music, the normal ringtone, or your own WAV/MP3 link. Everything is under Settings → *Hold queue & hold music*. Runs inside TeleCRM's Connect answer (`music_on_hold`), so **no Exotel flow change**; Exotel's own "Queue the caller?" switch is ignored for link-driven Connect applets. Migration `20261127000001_telecrm_hold_queue` applied 2026-11-27 ([doc](docs/operations-ivr.md#hold-queue-and-hold-music-2026-11-27)). Tests: `tests/routing/hold-queue.test.ts`. **Not yet tried on a real call** |
| Team → add/edit member: **Departments dropdown** (2026-11-27) | Pick departments from a searchable dropdown; chosen ones show as chips (× removes). `MultiSelect` in `src/components/common/form.tsx`. A person only becomes a **sticky agent** for departments they are in ([doc](docs/operations-ivr.md#how-a-sticky-agent-is-set)) |
| Sales line | Not needed (dropped) |
| **Menu (7 pages, 2026-11-26)** | Dashboard (with live calls + pending callbacks, the old Incoming Queue), Clients, Call History, **Reminders & Notes** (tabs), **Team** (tabs: Members / Departments & IVR keys / Extensions), Reports, **Settings** (tabs: Routing & call messages / Call simulator, admins only). Tabs are in the URL (`?tab=`); the old URLs `/incoming-queue`, `/notes`, `/departments`, `/extensions` and `/simulator` redirect (`next.config.ts`) |
| **Notes on any call** (2026-11-26) | Unknown callers can get notes too: migration `20261126000001_telecrm_call_notes` (applied) lets `tc_notes.client_id` be empty when `call_id` is set. Linking the number to a client moves those notes onto the client (`attachCallNotes`). Call-only notes are visible to whoever may see the call |

### Pending (owner actions)
1. ~~Create the **Exotel trial** account~~ (started 2026-11-25). Local `.env` has the `EXOTEL_*` values; the API keys were checked (HTTP 200 on `api.exotel.com`, Singapore region). ExoPhone: **+91 80 4729 0226**. Trial callers can also dial the shared trial number 095‑1388‑6363 and enter the account PIN, which is shown in Exotel → Apps. Both numbers run the app **"singlekeyadvisory1 Landing Flow"**, so build the TeleCRM flow inside that app. Still to do: verify the agent and test-client mobiles in Exotel. The keys were shared in chat once, so regenerate the Exotel API token after testing.
2. Build the **Exotel call flow** in App Bazaar and assign it to the ExoPhone ([doc](docs/exotel-integration.md) §2). **Built (2026-11-25)** in "singlekeyadvisory1 Landing Flow". The layout as built and the editor's limits are in [exotel-integration.md §2](docs/exotel-integration.md): hidden-link loops (only two are allowed), a new `noinput` step that rings the CRM desk, and **no Voicemail applet on the trial account**, so there's a callback reminder but no recording. All 19 URLs in the flow point to the tunnel in `.env` `APP_BASE_URL` (last updated 2026-11-27, after the tunnel restarted with a new address; before that 2026-11-26, after the tunnel stopped and calls were cut off right after connecting: that symptom means the tunnel is down). The tunnel and app now run in the user's own Command Prompt windows on port 3000. If the tunnel restarts, the address changes. To update the flow, replace the old host in every input or textarea of the flow editor (all 19 fields), save, then reload and check that `flow_data` holds only the new host. **Not yet tested with a real call.** Team mobiles: Sakshi (CRM desk), Harsh and Drashti are set. All three must be verified in Exotel under *My co-workers* (`/accounts` → INVITE, then a missed call from each phone). Rishab's phone (Exotel admin) is already verified and serves as the test "client".
3. Enter every agent's **mobile number** on the Team page.
4. ~~Set up **Google Drive** for recordings~~ (done 2026-11-26). Still to do: schedule `/api/recordings/archive` every 10 min, best once deployed at a fixed address. Delete the downloaded key file `telecrm-*.json` from Downloads.
5. Merge the branch and deploy to Vercel for real use.

### Local testing without Vercel
Exotel can reach the app on this PC through a **Cloudflare quick tunnel**: see [docs/local-testing-tunnel.md](docs/local-testing-tunnel.md). The local `.env` is set to `TELEPHONY_PROVIDER=exotel` with `APP_BASE_URL` pointing at the last tunnel address. On 2026-11-25 the app ran with `next start -p 3001` and the tunnel pointed at `http://localhost:3001`. If the tunnel was restarted since, its address changed: update `APP_BASE_URL`, restart the app and update every URL in the Exotel flow. Old copies of the app can keep a port busy (`EADDRINUSE`). Stop them with `taskkill //PID <pid> //F` from Git Bash.

## Quick start

```bash
npm install
cp .env.example .env
npm run dev        # http://localhost:3000 → "Demo Admin"
```

No Supabase keys? The app runs in demo mode with seeded in-memory data. With keys, it runs on the **shared SKA OS database** (additive `tc_*` tables; clients and employees are read from SKA OS). See [docs/setup-guide.md](docs/setup-guide.md) and [docs/database-schema.md](docs/database-schema.md).

## Try the routing (Call Simulator)

1. **Clients → New client**, add a phone number.
2. **Settings → Call simulator** tab (admins) → pick the client → *Start inbound call* → press `6` → no sticky → rings Jinofer → *Answers*.
3. Transfer to **Hiren** (department GST, *Agent answers*) → hang up. Hiren is now GST sticky.
4. Start another call → press `6` → "Hiren assisted you recently…" → press `1`.
5. Click **+73 h** and call again → sticky expired → CRM desk.
6. Missed-call: *Outbound call* (Hiren → client, *misses*) → new inbound call → press `2` → Hiren.
7. Set Hiren **Busy** / click **No answer** → CRM desk fallback. Pick **Sun (closed)** → after-hours message + callback reminder.

## Stack

Next.js 16 (App Router, `src/proxy.ts`), React 19, TypeScript, Tailwind CSS 4, Supabase (Postgres, Auth, RLS, Storage, Realtime), Zod, Vitest. Deploy on Vercel.

## Scripts

| | |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build / serve |
| `NEXT_DIST_DIR=.next-check npx next build` | Check build without touching the `.next` a running app uses |
| `npm run typecheck` | TypeScript |
| `npm test` | Unit, integration and routing tests (controlled dates) |
| `npx supabase test db` | RLS tests (local Supabase stack) |

## Docs

- [Architecture & diagrams](docs/architecture.md)
- [Operations IVR](docs/operations-ivr.md)
- [Routing rules](docs/routing-rules.md)
- [Database schema](docs/database-schema.md)
- [Exotel integration](docs/exotel-integration.md)
- [Reminders & Notes (live alerts, call back)](docs/reminders.md)
- [WhatsApp reminders (SendBuddy)](docs/whatsapp-reminders.md)
- [Call recordings on Google Drive](docs/recordings-google-drive.md)
- [Local testing with a tunnel (no Vercel)](docs/local-testing-tunnel.md)
- [Spec v1.1 compliance check](docs/spec-compliance.md)
- [Setup guide](docs/setup-guide.md)

## Roles

Admin (everything), CRM Desk (clients, calls, reminders, reports), Manager (clients incl. delete, reports), Agent (read CRM, notes, own reminders, own calls). Enforced in API routes and by RLS.
