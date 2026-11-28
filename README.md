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
| **Recordings to Google Drive** (`Client / Agent / Date`), Drive only | **Configured and working (2026-11-26).** Service account `telecrm-recordings@telecrm-515905.iam.gserviceaccount.com` (Google Cloud project `telecrm-515905`; key creation was allowed for that project by the Workspace org-policy admin). Shared Drive id `0AN2AhXaZ3BYOUk9PVA`; both values are in local `.env`. The first 3 test recordings were copied. **Copied automatically (2026-11-27):** the running server copies new recordings every 3 minutes and about 90 s after each call (background job, `src/lib/jobs/background.ts`). Deleted client, agent or date folders are created again ([doc](docs/recordings-google-drive.md) §3). On Vercel the cron routes are still needed. Fixed: a new folder that Drive search doesn't list yet no longer fails the copy |
| Office hours | Settings → Routing (admin): days, opens/closes, time zone. Default Mon–Sat 10:00–19:00 Asia/Kolkata. Outside them callers hear the after-hours message and get a callback reminder. Live setting since 2026-11-27: closes at **18:00**. **The message follows the hours (2026-11-27):** it uses `{days}`, `{opens}` and `{closes}`, so changing the hours changes what callers hear ("10 AM to 6 PM" / "shaam 6 baje"). Settings shows a live **Callers hear:** preview ([doc](docs/operations-ivr.md#office-hours)). Tests: `tests/unit/office-hours-text.test.ts` |
| **Language choice** (2026-11-26) | Calls start in **English**: welcome, recording notice, then "Hindi mein baat karne ke liye 0 dabaiye", then the English menu. Key 0 switches the menu and the rest of the call to Hindi; any other key carries on in English. Main language, the choice line and every message in both languages: Settings → What callers hear. No Exotel change needed ([doc](docs/operations-ivr.md#language-english-first-0-for-hindi-2026-11-26)) |
| Fix (2026-11-26) | Settings, Team and Reminders pages crashed with "Functions cannot be passed directly to Client Components": the tab icons were passed as components from server pages. They are now passed as elements (`UrlTabs`) |
| **Live reminders** (2026-11-26) | Reminders & Notes refreshes itself, groups reminders into Overdue / Today / Upcoming, shows a red overdue count in the menu, and pops up an alert (chime, optional desktop notification) when a callback falls due. **Call now** on a reminder rings the agent's mobile, then the client; the reminder closes itself when the client answers. Migration `20261126000002_telecrm_reminder_callback` applied 2026-11-26 ([doc](docs/reminders.md)) |
| **Incoming-call alert** (2026-11-27) | When a call is put through to an agent, the pop-up says **"You are getting a call"** and plays a **ringtone** (repeats every 3 s while it rings, stops when answered, dismissed or muted with the speaker button, gives up after 60 s). If the agent is in another tab or app and allowed desktop alerts (**Enable alerts** in the top bar), Windows shows a notification with the caller's name. Browsers only play sound after the agent has clicked on TeleCRM once since opening it. Code: `src/lib/utils/alerts.ts`, `IncomingCallScreen.tsx`. Tests: `tests/unit/call-alerts.test.ts` |
| **Busy → "your call is being redirected"** (2026-11-27) | When the extension, sticky agent or key-2 agent the caller asked for is Busy/Offline in TeleCRM, the caller hears "{name} is not available right now, so your call is being redirected…" (English or Hindi, editable in Settings) before the CRM desk rings. Not possible when the mobile just rings out (Exotel retries silently) ([doc](docs/operations-ivr.md#busy-or-offline-your-call-is-being-redirected-2026-11-27)). Tests: `tests/routing/busy-redirect.test.ts` |
| **Hold queue + hold music** (2026-11-27) | When nobody on the CRM desk is free, the caller hears the *On hold* message ("All our team members are on other calls… please stay on the line") instead of going straight to voicemail. TeleCRM then keeps ringing the desk members in turn, including Busy ones (they may be finishing another call; Offline ones are never rung), with **hold music**, until someone answers or the **longest hold** runs out (default 120 s). After that the call goes to voicemail with a callback reminder. The music plays to the caller whenever a phone rings. Default: **TeleCRM soft chime**, a calm tone TeleCRM generates and serves at `/api/exotel/hold-tone.wav` (Listen button in Settings; migration `20261127000004_telecrm_hold_tone`). Alternatives: Exotel's music, the normal ringtone, or your own WAV/MP3 link. Everything is under Settings → *Hold queue & hold music*. Runs inside TeleCRM's Connect answer (`music_on_hold`), so **no Exotel flow change**; Exotel's own "Queue the caller?" switch is ignored for link-driven Connect applets. Migration `20261127000001_telecrm_hold_queue` applied 2026-11-27 ([doc](docs/operations-ivr.md#hold-queue-and-hold-music-2026-11-27)). Tests: `tests/routing/hold-queue.test.ts`. **Not yet tried on a real call** |
| **Call transcripts** (2026-11-27) | Every recording and voicemail gets a transcript (Groq Whisper **or Google Gemini**, both free). By default you get the text as spoken plus an English translation, with `[mm:ss]` times. It appears under the recording on the call page (made automatically when the call is opened; **Try again** if it failed) and is saved as a `.txt` next to the recording on Google Drive. Only people who may hear the recording can read it. **Needs `GROQ_API_KEY` or `GEMINI_API_KEY` in `.env`**; until then transcripts are off. Groq refused our sign-up (`signup_blocked`, 2026-11-28), so Gemini was added as the alternative (aistudio.google.com/apikey; on Google's free tier the call audio may be used to improve Google's products). Limits: 25 MB (about 25 min) per call, about 8 h of audio a day; call audio goes to Groq (USA). Migration `20261127000003_telecrm_recording_transcripts` applied 2026-11-27 ([doc](docs/call-transcripts.md)). Tests: `tests/integration/call-transcripts.test.ts` |
| **Transfer a live call: "Call back from colleague"** (2026-11-27; during the call since 2026-11-28) | **While you are on a call, the dashboard shows an "On a call now" panel** at the top (caller, timer, note box, transfer). Before 2026-11-28 the option only appeared after the call ended, because Exotel reports nothing between connecting the agent and the end of the call; a call put through to an agent now counts as ongoing (`src/lib/routing/transfer-rules.ts`, `OngoingCallPanel`, `TransferBox`; tests `tests/integration/live-transfer.test.ts`). The call page and **Transfer →** in the live-calls list work too. Pick a colleague and click **Call back from …**. Tell the caller "<colleague> will call you right back" and hang up. TeleCRM rings the colleague's mobile, then the client; when the client answers, the transfer is recorded and seeds the colleague's sticky agent. The colleague must be Available with a mobile number. "I already transferred on my phone" still records a handset transfer. Migration `20261127000002_telecrm_callback_transfer` applied 2026-11-27 ([doc](docs/exotel-integration.md#4-transfers)). Tests: `tests/integration/callback-transfer.test.ts`. **Not yet tried on a real call** |
| Team → add/edit member: **Departments dropdown** (2026-11-27) | Pick departments from a searchable dropdown; chosen ones show as chips (× removes). `MultiSelect` in `src/components/common/form.tsx`. A person only becomes a **sticky agent** for departments they are in ([doc](docs/operations-ivr.md#how-a-sticky-agent-is-set)) |
| Sales line | Not needed (dropped) |
| **Menu (7 pages, 2026-11-26)** | Dashboard (with live calls + pending callbacks, the old Incoming Queue), Clients, Call History, **Reminders & Notes** (tabs), **Team** (tabs: Members / Departments & IVR keys / Extensions), Reports, **Settings** (tabs: Routing & call messages / Call simulator, admins only). Tabs are in the URL (`?tab=`); the old URLs `/incoming-queue`, `/notes`, `/departments`, `/extensions` and `/simulator` redirect (`next.config.ts`) |
| **Dashboard refresh** (2026-11-28) | No **Simulator** button on the dashboard any more (test calls: Settings → Call simulator, admins). The hero shows chips for live calls, line status (Exotel live / simulation) and overdue callbacks. Stat cards link to Call History and pulse while a call is live. **Callbacks pending** lists overdue first with "overdue 20h" / "due in 25m" chips and a **Call now** button (for the assigned agent or staff). **My reminders** shows only personal reminders, so callbacks are no longer listed twice. "Line is quiet" radar animation when nothing is live. Due-callback alerts are one compact deck (top card + "1 of 3", Dismiss all) that minimises to a pill; it starts as the pill on the dashboard and reopens when a new callback falls due. Code: `src/app/(dashboard)/dashboard/page.tsx`, `src/components/dashboard/*`, `DueDeck` in `src/components/reminders/LiveReminders.tsx`, `dueIn` in `src/lib/utils/date.ts` (tests `tests/unit/due-in.test.ts`), styles at the end of `src/app/globals.css` |
| **List pages: list + side preview** (2026-11-28) | Clients, Call History, Reminders & Notes and Team → Members show a compact list on the left and the picked item on the right (whole client or call page, reminder with Call now / Done, note with its client, member with Edit and recent calls). ↑/↓ move through the list; the pick is in the URL (`?open=<uuid>`); on phones the preview replaces the list with a back button. Code: `src/components/common/MasterDetail.tsx` ([doc](docs/list-pages.md)). Tests: `tests/unit/open-param.test.ts`. **Not yet checked in a browser** |
| **Login page refresh** (2026-11-28) | Greeting by time of day; the cursor starts in the username box (or the password box when the username is remembered). **Remember my username** (on by default) keeps only the username in this browser (`localStorage` `tc-login-username`), never the password. **Caps Lock is on** warning on the password. A wrong password clears the password box and shakes the card; empty fields shake it too (skipped with reduced motion). After signing in, a short "Signed in" tick shows (no name: the login page shows no person names anywhere, 2026-11-28) while the dashboard opens. Left panel: the original layout (headline, diagram, row of three features) with drifting glows. **Animated live-call diagram** (`RoutingDiagram.tsx`, styles `.rd-*` in `globals.css`): every 5.2 s it plays one real routing case, with generic callers only (Known client / New number / Client call, no names): the phone rings, a signal runs to the IVR, the key pressed pops up (Key 6 · GST / Key 1 · CRM / After hours), the signal runs on, and the sticky agent, CRM desk or callback reminder lights up with a badge (Answered / Ringing / Callback 10:00) while the others dim. A caption below says what happened. With reduced motion it shows one case, still. A rotating feature card was tried and removed again on request. On short screens the diagram **shrinks** instead of disappearing (it used to be hidden below 640 px height, which is most laptops); the intro paragraph goes first below 700 px, and the diagram is hidden only below 480 px. Checked in Chrome at 1280×585: fits, no scrolling, no console errors. Code: `src/app/(auth)/login/page.tsx`, `RoutingDiagram.tsx`, `src/lib/utils/login-prefs.ts` (greeting, remembered username: only a valid username/email is stored or read back, and blocked storage is ignored), login styles at the end of `src/app/globals.css`. **Fixed:** a wrong password used to reload the login page (`apiFetch` sent every 401 to `/login`), wiping the error; it now stays on the page. Tests: `tests/unit/login-prefs.test.ts`, `tests/unit/api-fetch-401.test.ts` |
| **Notes on any call** (2026-11-26) | Unknown callers can get notes too: migration `20261126000001_telecrm_call_notes` (applied) lets `tc_notes.client_id` be empty when `call_id` is set. Linking the number to a client moves those notes onto the client (`attachCallNotes`). Call-only notes are visible to whoever may see the call |

### Pending (owner actions)
1. ~~Create the **Exotel trial** account~~ (started 2026-11-25). Local `.env` has the `EXOTEL_*` values; the API keys were checked (HTTP 200 on `api.exotel.com`, Singapore region). ExoPhone: **+91 80 4729 0226**. Trial callers can also dial the shared trial number 095‑1388‑6363 and enter the account PIN, which is shown in Exotel → Apps. Both numbers run the app **"singlekeyadvisory1 Landing Flow"**, so build the TeleCRM flow inside that app. Still to do: verify the agent and test-client mobiles in Exotel. The keys were shared in chat once, so regenerate the Exotel API token after testing.
2. Build the **Exotel call flow** in App Bazaar and assign it to the ExoPhone ([doc](docs/exotel-integration.md) §2). **Built (2026-11-25)** in "singlekeyadvisory1 Landing Flow". The layout as built and the editor's limits are in [exotel-integration.md §2](docs/exotel-integration.md): hidden-link loops (only two are allowed), a new `noinput` step that rings the CRM desk, and **no Voicemail applet on the trial account**, so there's a callback reminder but no recording. All 19 URLs in the flow point to the tunnel in `.env` `APP_BASE_URL` (last updated **2026-11-28 ~16:45 IST** to `insured-modifications-compaq-rational`, after two tunnel restarts that day had cut every call off with "Client hung-up before connect"; checked by reloading the editor: 19 new, 0 old. Before that 2026-11-27 ~17:30 IST, the second time that day: the tunnel window was still running but its address had stopped existing, so every call was cut off. Check with `curl <APP_BASE_URL>/login`: no answer means restart the tunnel and update the flow; before that 2026-11-26, after the tunnel stopped and calls were cut off right after connecting: that symptom means the tunnel is down). The tunnel and app now run in the user's own Command Prompt windows on port 3000. If the tunnel restarts, the address changes. To update the flow, replace the old host in every input or textarea of the flow editor (all 19 fields), save, then reload and check that `flow_data` holds only the new host. **Not yet tested with a real call.** Team mobiles: Sakshi (CRM desk), Harsh and Drashti are set. All three must be verified in Exotel under *My co-workers* (`/accounts` → INVITE, then a missed call from each phone). Rishab's phone (Exotel admin) is already verified and serves as the test "client".
3. Enter every agent's **mobile number** on the Team page.
4. ~~Set up **Google Drive** for recordings~~ (done 2026-11-26). Copying now runs by itself on the office PC (2026-11-27); once deployed on Vercel, schedule `/api/recordings/archive` every 10 min. Delete the downloaded key file `telecrm-*.json` from Downloads.
5. Merge the branch and deploy to Vercel for real use.
6. **Call transcripts:** create a free key at aistudio.google.com/apikey and add `GEMINI_API_KEY=` (or, if Groq sign-up works, console.groq.com → `GROQ_API_KEY=`) (and optionally `TRANSCRIPT_LANGUAGE=both|original|english`) to `.env`, then restart TeleCRM ([doc](docs/call-transcripts.md)).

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
- [Call transcripts (Groq or Gemini, free)](docs/call-transcripts.md)
- [Local testing with a tunnel (no Vercel)](docs/local-testing-tunnel.md)
- [Spec v1.1 compliance check](docs/spec-compliance.md)
- [List pages (list + side preview)](docs/list-pages.md)
- [Setup guide](docs/setup-guide.md)

## Roles

Admin (everything), CRM Desk (clients, calls, reminders, reports), Manager (clients incl. delete, reports), Agent (read CRM, notes, own reminders, own calls). Enforced in API routes and by RLS.
