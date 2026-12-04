# Exotel integration (live calls)

TeleCRM decides every routing step; Exotel plays prompts, collects keys and rings mobiles.
Exotel stores none of our data. Plan: **PSTN** — agents answer on their own mobiles, clients
always see the office number (ExoPhone). Exotel's built-in sticky agent is **not** used.

Sources: Exotel support articles for the Connect (dynamic URL), Gather, Greeting (dynamic
text), Passthru, Switchcase and Voicemail applets, and developer.exotel.com for
*Connect Two Numbers* and *StatusCallback*.

## 1. Server settings (Vercel → Project → Environment Variables)

| Variable | Value |
|---|---|
| `TELEPHONY_PROVIDER` | `exotel` |
| `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN` | Exotel Dashboard → Settings → API Settings |
| `EXOTEL_SUBDOMAIN` | `api.exotel.com` (Singapore) or `api.in.exotel.com` (Mumbai) — as shown in API Settings |
| `EXOTEL_OPERATIONS_NUMBER` | The ExoPhone in E.164, e.g. `+919513886363` |
| `APP_BASE_URL` | Public https address of the app, e.g. `https://telecrm.example.com` |
| `TELEPHONY_WEBHOOK_SECRET` | A long random string (e.g. `openssl rand -hex 24`) |

Never commit these. Exotel cannot sign its requests, so the secret is part of every URL you
paste into Exotel (`?token=…`). Treat those URLs as passwords; rotate the secret if one leaks.

In TeleCRM: every agent who can be rung needs a **mobile number** (Team page). Agents without
one are skipped on live calls (the caller goes to the CRM desk instead).

## 2. Call flow to build in Exotel (App Bazaar → Create a new flow)

`<APP>` = `APP_BASE_URL`, `<T>` = `TELEPHONY_WEBHOOK_SECRET`. All applet URLs use **GET**.

```
① Passthru  "start"     <APP>/api/exotel/flow/start?token=<T>
      ↓
② Switchcase (reads {"select": ...})
      menu      → ③
      sticky    → ③
      dial      → ⑤
      voicemail → ⑦
      ended     → Hangup
③ Gather    (configure via URL)  <APP>/api/exotel/flow/gather?token=<T>
      ↓ (after input, and on URL failure)
④ Passthru  "input"     <APP>/api/exotel/flow/input?token=<T>   → back to ② Switchcase
⑤ Greeting  (Read text like a robot = URL)  <APP>/api/exotel/flow/prompt?token=<T>
      ↓
⑥ Connect   (configure via URL)  <APP>/api/exotel/flow/connect?token=<T>
      After the call conversation ends → ⑨
      If nobody answers                → ⑦
      We didn't dial anyone            → ⑦
⑦ Greeting  (URL)  <APP>/api/exotel/flow/prompt?token=<T>     (says the voicemail / after-hours text)
      ↓
⑧ Voicemail  (finish key #)  → Passthru <APP>/api/exotel/flow/voicemail?token=<T> → Hangup
⑨ Passthru  "end"       <APP>/api/exotel/flow/end?token=<T>   → Hangup
```

### The flow as actually built (2026-11-25, app "singlekeyadvisory1 Landing Flow", id 1374245)

The classic App Bazaar editor (`my.exotel.com/<sid>/flows/edit/<id>`) differs from the plan above in three ways:

1. **No visible "go back" option.** A box can only receive a newly dropped box. The editor stores each link as a hidden `next`-style value holding the target's path (`start/<id>/<id>…`). Setting that value to an earlier box's path makes a loop, and it saves. This was used for: input Passthru → Switch Case, and Switch Case `sticky` → the same Gather. **More loops made Exotel's save hang and then fail with "An unknown error occurred"** (the Gather's no-input exit → Switch Case, and links across branches). Keep to these two.
2. **The Gather's "no input" exit can't loop**, so it goes to `<APP>/api/exotel/flow/noinput?token=<T>`, which rings the CRM desk (`Engine.handleNoInput`), then its own Greeting → Connect → end / voicemail branch. Exotel already repeats the menu once before taking this exit.
3. **This trial account has no Voicemail applet.** "Nobody answers", the `voicemail` case and after hours all run Greeting (prompt) → Passthru `voicemail` → Hangup. The caller hears the message and TeleCRM creates the callback reminder, but **no voicemail is recorded**. Ask Exotel to enable the Voicemail applet, then put it between the Greeting and the Passthru. Until then, word Settings → *Voicemail / after-hours prompts* as "we will call you back" rather than "leave a message".

```
Start → Passthru start ─ok→ Switch Case
   menu, sticky → Gather (URL; fallback = same URL)
        digits      → Passthru input ─ok→ (loop) Switch Case
        no input    → Passthru noinput → Greeting prompt → Connect* 
        URL failure → Hangup
   dial      → Greeting prompt → Connect*
   voicemail → Greeting prompt → Passthru voicemail → Hangup
   ended, default → Hangup
Connect* (configure via URL, primary + fallback = connect URL, record on, no-answer = redirect)
   after the conversation ends → Passthru end → Hangup
   if nobody answers / didn't dial → Greeting prompt → Passthru voicemail → Hangup
```

Not wired yet: the Passthrus' "if the URL returns anything else" exits (server down). Exotel then ends the call.

**When `APP_BASE_URL` changes** (a new tunnel address), every URL in these boxes must be changed: **41 fields** since 2026-12-01 (31 after the same-call transfer boxes of 2026-11-30, 19 before) across Passthru, Gather, Greeting (Read Text) and Connect.

**After the conversation (2026-11-30, same-call transfer).** Each of the two "end" Passthrus (after the main Connect, and after the no-input Connect) no longer goes to Hangup but to a short branch, saved and checked on 2026-11-30:

```
Passthru end ─ok→ Greeting (prompt URL) → Connect* (connect URL, same settings as the main Connect)
     after the conversation ends → Passthru end
     if nobody answers           → Greeting (prompt URL) → Passthru voicemail
     we didn't dial anyone       → (empty: falls back to "if nobody answers")
```
- With a transfer waiting, `end` rings the colleague: the Greeting says "Please stay on the line. We are connecting you to Hiren." and the Connect rings Hiren.
- Without one, the call is closed and, if the caller is still on the line (the agent hung up first), the Greeting says "Thank you for calling Single Key Advisory. Goodbye." and the Connect dials nobody.
- Loops back to the Switchcase were tried first and are not possible: Exotel's save hangs (as on 2026-11-25). The new boxes form a plain tree, no links back.
- Box ids: branch 1 `ae8ab52` → `a70c9e1` → `a7e6b12` / `afd6a42` → `ae5d537`; branch 2 `ac2789d` → `a2c577` → `a4016c8` / `abf7afc` → `aa7a4a5`. When copying a Connect's settings in the editor, never copy its link fields (`next`, `no-answer-redirect-number`): a cross-link makes the drop and the save fail.
**After a missed ring (2026-12-01, `EXOTEL_ANNOUNCE_REDIRECT=on`).** The two "if nobody answers" branches of the main Connect and the no-input Connect now go on to a second Connect, so the caller hears who the call goes to *before* the next phone rings:

```
Connect* if nobody answers → Greeting (prompt) → Passthru redial
     200 (moved on to someone) → Connect* (connect URL)
          after the conversation ends → Passthru end
          if nobody answers           → Greeting (prompt) → Passthru voicemail
     anything else (409)       → Hangup   (redial already did the voicemail step)
```
- How it works: on the **first** missed ring, `connect` moves the call on (CRM desk etc.) but returns the same number, so Exotel stops ringing and takes "if nobody answers". The Greeting then says "Harsh is not available right now, so your call is being redirected… We are connecting you to Prachi…", and `redial` answers 200 so the second Connect rings Prachi. A missed ring in the second Connect re-dials inside it as before (the message then plays when someone answers, `start_call_playback`), so a call is never announced twice.
- `redial` when the call is not moving on to anyone (voicemail, after hours, caller gone): it does what `voicemail` does (reminder, recording) and answers 409, and the Passthru's other exit hangs up.
- Box ids: branch 1 `ac8848` (was `voicemail`, now `redial`) → `a7a622e` Connect → `a97905a` end / `a543435` Greeting → `ad3c54a` voicemail; other exit `a767af9` Hangup. Branch 2 `a847400` (now `redial`) → `aa471b8` Connect → `a7857ab` end / `a51f3a1` Greeting → `a1b6138` voicemail; other exit `a506ef8` Hangup. Saved and checked 2026-12-01.
- Not covered: a redirected call that is later transferred on the same call (the new Connects' "end" Passthrus have no Greeting/Connect after them, so the caller is not put through; the call-back transfer still works). A missed ring after a same-call transfer still re-dials silently.
- Turn off: remove `EXOTEL_ANNOUNCE_REDIRECT` in Vercel and redeploy. The boxes can stay: with it off, `redial` behaves like `voicemail`.

- The "Record this call?" checkbox of the new Connects is hidden in "configure via URL" mode; recording comes from TeleCRM's Connect answer (`record: true`).

Notes:
- **One Switchcase** with five cases: `menu`, `sticky`, `dial`, `voicemail`, `ended`.
- **Fallbacks:** for every applet set the error / timeout path to a Connect applet that rings
  the CRM desk group directly, so a server problem never drops a call. Set the Gather and
  Connect *Fallback URL* to the same URL (Exotel retries it if the first attempt fails).
- **Timeouts:** Exotel waits 5 s for Gather and Connect URLs. Keep the app in the same region
  as the database (Vercel `bom1` / Mumbai if Supabase is in Mumbai).
- **Recording:** the Connect response asks Exotel to record (dual channel). The greeting says so
  (Settings → *Recording notice*).
- Do **not** enable Exotel's native sticky-agent option.

### What each URL returns

| Step | Response |
|---|---|
| `start`, `input`, `noinput` | `text/plain` body `{"select":"menu" \| "sticky" \| "dial" \| "voicemail" \| "ended"}` |
| `gather` | JSON: `gather_prompt.text` (welcome by name + recording notice + menu, or the sticky sub-menu), `max_input_digits` 7, `finish_on_key` `#`, `input_timeout` 4 s, `repeat_menu` 1 |
| `prompt` | `text/plain` text to speak ("Connecting you to Hiren … extension 2 0 5", voicemail or after-hours message). Answers HEAD with the same headers |
| `connect` | JSON: `destination.numbers` = the agent's mobile, `fetch_after_attempt: true`, `record: true`, `max_ringing_duration` 30, `music_on_hold` from Settings → Hold queue & hold music (`default_tone` / `operator_tone` / `custom_tone` + link). While the caller is on hold (nobody on the CRM desk free) each re-fetch returns the next desk member, never the same number twice in a row ([hold queue](operations-ivr.md#hold-queue-and-hold-music-2026-11-27)). The flow editor's Music on hold and "Queue the caller?" fields are ignored for this URL-configured Connect |
| `end`, `voicemail` | `text/plain` `{"select":"ended"}` |

**Spoken short forms (2026-12-01).** Every text TeleCRM gives Exotel to speak (Gather menu, Greeting, Connect announcement) goes through `speakable()` (`src/lib/utils/speech.ts`): **MIS** and **ROC** are spelled letter by letter ("M I S", "R O C"), so the voice does not read them as "miss" and "rock". Applies to greetings typed in Settings too. Add more short forms to `SPELL_OUT`.

**Who the call goes to after a missed ring (2026-12-01).** When the rung agent does not pick up, Exotel re-fetches `connect` and dials the next person without playing a Greeting. That re-fetch now also returns `start_call_playback` (`playback_to: "both"`, text): "Hiren could not take the call. Your call is being transferred to Prachi." (Hindi: "… abhi call nahi le paaye. Aapki call Prachi ko transfer ki ja rahi hai."), with "our team" when several phones ring at once. Exotel plays it when the next person answers. Exotel's docs don't say exactly when "both" plays to the caller: **check on a real call**. The redirect before ringing (person asked for is Busy/Offline) now also names who the call goes to, even when that person has no extension (`connectingTo`), unless the redirect message is left empty in Settings. Same-call transfers already say "We are connecting you to …" through the Greeting.

**"You last spoke with …" before the menu (2026-12-02).** A caller who has a **sticky agent** (the same rule and person as the Sticky Clients page; with several departments, the one answered most recently) first hears: "You last spoke with Harsh. To talk to Harsh again, press 1. For all other options, press 2." (Hindi: "Pichhli baar aapki baat Harsh se hui thi …"), after the welcome and recording notice. Keys: **1** rings that person (busy/no answer → CRM desk, like an extension), **2** plays the menu (no welcome again), **3–9** go straight to that department, **0** repeats the offer in the other language, **no key** → CRM desk (Exotel's no-input exit can't loop back to the menu). It uses the same Gather → `input` Passthru applets (session stays `greeting` with `context.lastOffer`), so **nothing changes in the Exotel flow**. The Gather answers `max_input_digits` 1, no `#`. Not offered when the person is inactive or (live) has no mobile number. Wording: Settings → IVR messages → *Last spoke with (before the menu)*; must contain `{name}`; leave it empty to turn the offer off. Choosing 1 files the call under that sticky department, so answering renews the sticky agent. Until 2026-12-02 evening it used the last conversation in any direction, which could name someone other than the sticky agent (e.g. after an outgoing call): changed so the message and the Sticky Clients page always agree. Code: `stickyMap` (`src/lib/services/sticky-map.service.ts`), `offerLastContact` / `pendingOffer` in `routing.engine.ts`, `Flow.gather`. Tests: `tests/routing/last-contact.test.ts`.

**Menu as a message (2026-12-04).** Exotel reads the Gather's text in a different voice from the Greeting applet's, and the office prefers the Greeting voice. With `EXOTEL_MENU_VIA_GREETING=on` the Switchcase's **menu** and **sticky** exits go to a **Greeting** applet (dynamic URL `<APP>/api/exotel/flow/prompt?token=<T>`) placed **before** the Gather: `prompt` then returns the welcome, recording notice and menu (or the re-prompt + menu, the "you last spoke with …" offer, the sticky offer), and the Gather only plays a short beep (`/api/exotel/beep.wav`) and waits 8 s for the key (repeated once). The whole call is then in one voice. Catch: callers can't press a key while the menu is spoken; they press after the beep. Turning the switch off brings the old behaviour back (the extra Greeting then just says "Please hold."). Code: `src/lib/telephony/beep.ts`, `Flow.prompt` / `Flow.gather`.

**Built in flow 1374245 on 2026-12-04 and switched on:** Switch Case `a79b16` got a new case **say** with a new Greeting **`a8e386d`** (text from the same `/api/exotel/flow/prompt` URL as the dial Greeting `aee7100`; next = the Gather `a169ff7`). The cases **menu** and **sticky** now point to `a8e386d` instead of straight to the Gather. `EXOTEL_MENU_VIA_GREETING=on` in Vercel. To undo: set it to `off` (the Greeting then only says "Please hold.") or point menu/sticky back to `a169ff7`.

**Each thing said once (2026-12-04, night).** The offer Gather answers `repeat_menu: 0` (it used to be repeated once when no key was pressed), and the language option ("press 0 for Hindi") is only in the first prompt of the call: the menu after the offer, after a wrong key, and every `repeat_gather_prompt` use `Engine.menuOnly` (the menu alone). Key 0 still switches the language at any menu.

**Calls dropping (2026-12-04, night): the shared Supabase API queue.** Postgres itself was idle, yet a 16-row read through the Supabase API (PostgREST) took 0.3 s, 9.7 s or 29.7 s: TeleCRM's requests wait in the same API pool as SKA OS's helpdesk traffic. `flow/start` took 12-21 s and `flow/connect` up to 159 s, and Exotel (~5 s) hung up; even the 4 s "menu" answer arrived late because the provider-event log insert ran first. Now: (1) the event log is written alongside the step and finished after the response (`withProviderEventLog` `background`); (2) every live step answers within 4 s with a safe answer if the database is slow: start "menu", gather the menu as text, input/noinput "dial" (or "menu" when nothing was pressed), say "Please stay on the line", connect the first available CRM desk member (`Flow.fallbackSay`, `Flow.fallbackConnect`); (3) team members, departments and department members are cached 20 s per server (`REF_TABLES` in `supabase.store.ts`, cleared on any write). **Lasting fix (owner decision):** a bigger Supabase compute size (more API connections) or TeleCRM connecting to Postgres directly through the Supabase pooler (needs the database connection string). Tests: `tests/unit/slow-database.test.ts`, `tests/unit/ref-cache.test.ts`.

**Transfer chosen while the phone still rings (2026-12-04).** Exotel does not report when the rung agent picks up, so a same-call transfer can be chosen while the phone is still ringing. If that agent then does not pick up (no-answer, busy/rejected, failed), `handleDialResult` now starts the handover and rings the chosen colleague (it used to cancel it and continue to the CRM desk). A new choice replaces a waiting transfer (`handoverCall`). When the agent did answer, the transfer still waits for the agent to hang up: Exotel has no API to end the agent's leg. Under a slow database the Gather also answers within 4 s with the menu as text from the cached settings (`Flow.fallbackGather`).

**Slow shared database (2026-12-04, afternoon).** Calls kept dropping or going silent: `flow/start` took 5-24 s and one `flow/input` 15.6 s. `pg_stat_statements` showed the load comes from **SKA OS's helpdesk** on the same database (`helpdesk.messages` queries averaging ~3.5 s over ~9,700 calls, `helpdesk.archive_old_mail()`, `helpdesk.rethread_maintenance()`), not from TeleCRM. TeleCRM now (1) caches the routing settings 30 s (`loadRoutingConfig`, cleared by Settings -> Save) instead of reading them on every step, (2) answers the first step with "menu" after `START_BUDGET_MS` (4 s) and finishes setting the call up in the background (the Gather finds or creates the call), (3) lists the voice-clip bucket once a minute instead of one storage request per clip. The real fix is on the SKA OS side (those helpdesk queries) or a bigger Supabase compute size. Tests: `tests/unit/slow-database.test.ts`.

**Calls dropping at the start (fix 2026-12-04).** Exotel ends the call when the first Passthru (`flow/start`) takes more than ~5 s. On 2026-12-04 the database was slow for a few minutes (a 16-row read took 9 s) and `flow/start` took 5-12 s, because it also looks up the sticky agent / last contact for the "you last spoke with" offer. That lookup now gets at most `OFFER_BUDGET_MS` (1.5 s); if slower, the call starts without the offer and the late result is ignored.

**Ringing the announced person (fix 2026-12-04).** A new Connect's first fetch still carries the previous Connect's `DialCallStatus`/`DialWhomNumber`. TeleCRM counted that left-over "no-answer" against the person it was about to ring, so after "transferred to Sakshi" Sakshi was skipped and the previous number rang again. Now the session remembers the numbers it last asked Exotel to ring (`context.dialPending`, `Engine.noteDialPending`) and a failed ring counts only for one of those.

### How the steps map to the routing engine

| Exotel event | Engine |
|---|---|
| start / first Gather | `startInbound` (caller ID, after-hours check). Registered once per `CallSid` |
| input (`digits`, quotes and `#` stripped) | `handleInput` (last-contact offer, extension / key 1–9) or `handleStickyChoice` |
| noinput (Gather's "no input" exit) | `handleNoInput` → CRM desk (from the menu or the sticky offer), else voicemail when no desk member is reachable |
| Connect re-fetch with `DialCallStatus` busy / no-answer / failed | `handleDialResult` → CRM desk number, or voicemail (same number again so Exotel stops) |
| end (`DialCallStatus=completed`) | answered by the rung agent → `hangup` (duration from the leg's `OnCallDuration`) |
| voicemail (`RecordingUrl`) | `leaveVoicemail` → callback reminder + recording link saved |

Duplicate or late callbacks answer from the call's current state instead of failing.

## 3. Click-to-call (outbound, feeds key 2)

The **Call** button on a client calls Exotel *Connect Two Numbers*:
`POST https://<EXOTEL_SUBDOMAIN>/v1/Accounts/<SID>/Calls/connect.json` with `From` = agent
mobile (rung first), `To` = client, `CallerId` = ExoPhone, `Record=true`,
`CustomField` = our call id, `StatusCallback` = `<APP>/api/exotel/status?token=<T>`
(events `answered` + `terminal`, JSON). The status callback closes the call with its talk time;
the agent then becomes the client's "last outbound agent" for key 2.

If Exotel refuses (wrong credentials, trial/KYC limits), the call is saved as **failed** with
Exotel's message, and the agent sees the reason.

## 3b. Calls whose end is never reported (2026-11-30)

**Transfer disappears within seconds (2026-12-01).** When the caller hangs up first, Exotel calls none of our URLs, so the call looked live (with **Transfer**) until the 2-minute job closed it. Now, while someone has a live call open (dashboard *On a call now*, the call page, the live-calls list), `/api/calls` asks Exotel about that call (`refreshIfEnded` in `stale-calls.service.ts`: open calls at least 15 s old, at most one lookup per call every 4 s since 2026-12-02) and closes it the normal way when Exotel says it ended. Transfer then goes away on the next refresh (5 s on the dashboard). Tests: `tests/integration/stale-calls.test.ts`.


Exotel calls the flow's `end` / `voicemail` step only when the flow reaches it. If the caller hangs up while an agent's phone rings, nothing arrives, and the call stayed *connecting*: the agent's pop-up kept saying "You are getting a call" and no missed-call reminder was made.
- **Pop-up:** shows a call only for `RING_WINDOW_MS` (45 s since 2026-12-02, was 75 s) after its current ring started, and while it shows it asks `/api/calls?id=` every 4 s, which asks Exotel whether the call ended, so it closes a few seconds after the caller hangs up (it used to stay 30–60 s). While the agent talks Exotel still reports nothing, so a call answered on the mobile keeps its pop-up until the 45 s are up (or ×). `liveCalls` adds `ringing_since` (the call session's `updated_at` while dialing, which changes on every ring, including hold-queue re-rings).
- **Background check:** every background-job run (3 min, `src/lib/jobs/background.ts`) calls `closeEndedCalls` (`src/lib/services/stale-calls.service.ts`). For open Exotel calls older than 2 minutes it reads `GET https://<subdomain>/v1/Accounts/<sid>/Calls/<CallSid>.json` and, when Exotel says the call ended (completed, no-answer, busy, failed, canceled): an inbound call with a recording was answered by the rung agent; without a recording it is missed with a callback reminder; an outbound call gets the normal end handling. Calls in progress are left alone; Exotel errors are retried next run.
- **Last resort:** the database function `tc_close_stale_calls` (6 hours, maintenance cron).

## 4. Transfers

Exotel has no transfer API on the PSTN plan, so a live call cannot jump to another phone. There are two ways to hand a call over. Both are under **Transfer call** on the call page, and in the dashboard's **On a call now** panel.

**During the call (2026-11-28).** Exotel tells TeleCRM nothing between putting the call through to the agent (`flow/connect`) and the end of the call (`flow/end`). So while the agent is talking, the call still reads *connecting* and has no answer time; until 2026-11-28 the transfer box only appeared after the call ended. Now a call that is put through to an agent and has not ended counts as **ongoing** and can be transferred (`src/lib/routing/transfer-rules.ts`):
- **Dashboard → On a call now** (`OngoingCallPanel`): appears at the top of the dashboard while the signed-in agent has a call. It shows the caller, a running timer, a note box and the transfer controls. If the agent has more than one call, chips switch between them.
- The live-calls list shows **Transfer →** on every ongoing call, and the incoming-call pop-up has a **Transfer** link to the panel.
- If the colleague reaches the client before Exotel reports the end of the first call, the end still names the first agent as the one who answered. `keepCallbackTransfer` in `exotel.flow.ts` then puts the call back with the colleague, so their sticky agent is seeded. Tests: `tests/integration/live-transfer.test.ts`.

**Client first, with a message (2026-11-30, needs `EXOTEL_FLOW_ID`).** With `EXOTEL_FLOW_ID` set to the call flow's id (1374245), a call-back transfer rings the **client first**: Exotel's "connect a number to a call flow" (`Calls/connect` with `Url=http://my.exotel.com/<sid>/exoml/start_voice/<flow id>`, `CustomField` = our call id) calls the client and runs the **same flow** as incoming calls, so nothing changes in Exotel. The flow steps recognise the outbound transfer call (`isClientFirstLeg`, marked "client first" in `route_reason`):
- `start` → `dial`; `prompt` → "Hello from Single Key Advisory. We are connecting you to Prachi. Please stay on the line." (Hindi when the line's main language is Hindi: "Namaste, Single Key Advisory se. Aapko Prachi se joda ja raha hai. Kripya line par bane rahiye.");
- `connect` → the colleague's mobile, with the hold music while it rings, recorded;
- the conversation ends → `end`: the transfer is **answered** and the original call moves to the colleague, as before;
- the colleague doesn't pick up → Exotel re-fetches `connect` with the failure, gets the same number back and takes the "nobody answers" branch: the client hears "Sorry, Prachi could not take the call right now. We will call you back shortly.", the transfer closes as **no answer**, and a callback reminder (due now) is assigned to the colleague (`clientFirstFailed`).
- Exotel's `answered` status event only means the client picked up, so it is ignored for these calls; the `terminal` event closes a call the flow never marked answered.
- These calls are placed **without** `StatusCallbackEvents`: Exotel refuses a call into a flow that asks for the `answered` event ("Invalid 'StatusCallbackEvents' specified", seen live 2026-11-30), so it reports only the end (its default). Test: `tests/unit/exotel-provider.test.ts`.
Without `EXOTEL_FLOW_ID` the old order below is used (colleague first, no message). Tests: `tests/integration/client-first-transfer.test.ts`. On the trial account the client's number must be verified in Exotel.

**Same call (default for live incoming calls since 2026-11-30, `EXOTEL_SAME_CALL_TRANSFER=on`).** The agent picks the colleague and clicks **Transfer to Hiren**, tells the caller, and hangs up. Nothing is dialled at the click: `handoverCall` stores the transfer on the session (`context.handover`), and the Transfer box says "Ready: hang up now". When the agent hangs up, Exotel's `end` step arrives with the caller still on the line; `startHandover` rings Hiren (state *dialing*), and the boxes after "end" (above) say "Please stay on the line. We are connecting you to Hiren." and ring him **on the same call**. Hiren answers → the transfer is *answered*, the call is his (sticky seeded) and keeps the first answer time, so the duration covers the whole call; both recordings are kept. Hiren doesn't answer → the transfer is *no answer* and routing goes on (CRM desk without the first agent, hold queue, voicemail). The caller hangs up while Hiren rings → the call stays *completed* with the first agent, the transfer is *no answer*, and Hiren gets a callback reminder. Outbound calls (Call now) have no flow, so they still use the call-back below. Code: `handoverCall` / `startHandover` / `settleHandover` in `routing.engine.ts`, `end` in `exotel.flow.ts`; tests `tests/integration/same-call-transfer.test.ts`.

**A step that never answered (2026-12-01).** On a real same-call transfer (17:42 IST) the agent hung up and Exotel's `end` request reached TeleCRM but never finished (its event stayed `received`; no error logged): no transfer ring followed and the caller heard silence. Most likely a database request that never got a reply, since the database client had no time limit. Now every database request gives up after 8 s (`fetchWithTimeout` in `src/lib/supabase/server.ts`; reads are tried once more, writes are not), so a step fails fast instead of hanging, and every flow step is logged with its time (`[exotel] flow/<step> <CallSid> <ms> ms`, a warning above 3 s) in Vercel → Logs. Tests: `tests/unit/db-timeout.test.ts`.

**Transfer clicked while the phone was still ringing (2026-12-01).** Exotel does not report when the agent picks up, so Transfer is offered while the agent's phone rings. If that agent then never answers (or the call ends before they hang up), the waiting transfer is now **cancelled** (`failed`, trail "Transfer to Sakshi cancelled: Harsh did not answer") and the call goes on as usual (CRM desk, hold, voicemail). Before, it stayed `initiated` for good and the call page showed "transfer in progress" (one such transfer, 2026-12-01 09:18 UTC, was set to `failed` by hand). Also: when a same-call transfer's colleague does not answer, the hold queue no longer rings the agent who handed the call over. Code: `dropWaitingHandover`, `holdQueue` in `routing.engine.ts`; tests `tests/integration/same-call-transfer.test.ts`.

**A. Call back from colleague (default before 2026-11-30; still used for outbound calls, and for all calls when `EXOTEL_SAME_CALL_TRANSFER` is not `on`).**
1. The agent picks the colleague (and department) and clicks **Call back from <colleague>** (during the call or just after), tells the caller "<colleague> will call you right back", and hangs up.
2. TeleCRM places a click-to-call: Exotel rings the **colleague's mobile first**, then the **client**. It is the same mechanism as *Call now* on reminders. API: `POST /api/call/transfer/callback`, engine `callbackTransfer`.
3. When the client answers (Exotel's `answered` status callback), the transfer becomes **answered** by itself. The original call now belongs to the colleague, keeping its original answer time, which seeds the colleague's sticky agent for the department. If the colleague or the client doesn't pick up, the transfer closes as no answer or busy, and the trail says "call the client back yourself".
4. The call page refreshes every 5 s while the call-back rings, and shows a link to the call-back call.

Rules:
- The colleague must be **Available** and have a **mobile number** on the Team page.
- The call must be **live**: with an agent now (ringing them or talking), inbound or outbound. Since 2026-11-30 an ended call cannot be transferred, and the call page no longer shows **Transfer call** after the call ends; to reach the client again use **Call now**. After the agent hangs up, a call-back that is still connecting shows as **Transfer in progress** until it settles. A call still in the menu, or one nobody answered, cannot be transferred.
- Only one transfer per call can be in progress at a time.
- Only the agent on the call (or being rung for it), the CRM desk, a manager or an admin can do it.
- On the trial account both mobiles must be verified in Exotel.
- `tc_call_transfers.callback_call_id` links the transfer to the call-back (migration `20261127000002_telecrm_callback_transfer`).

**History for both agents (2026-11-30).** A transfer moves the call to the colleague (routed and answered agent), so the agent who handed it over used to lose it from Call History. Now every agent who handed over or took over a call (`tc_call_transfers` from/to, including the call-back call) sees it in Call History and may hear its recording (`transferred` set in `scopeFor`, `src/lib/services/access.service.ts`). The list row reads "Drashti → Prachi", and the agent filter finds the call under both names. Tests: `tests/integration/transfer-history.test.ts`.

**B. I already transferred on my phone.** The agent conferences the colleague on the handset (Add call → Merge), then records whether they took the call (**Did they take the call?**). On most networks the conference ends when the agent who started it hangs up. Recording a transfer this way is only offered while the call is live in the IVR session. An answered transfer to a department member seeds that department's sticky agent.

## 5. Trial account

- Outbound calls work only to **verified users** of your Exotel account until KYC is approved
  (Exotel returns "not yet KYC compliant"). Add each test agent as an Exotel user and verify
  their mobile.
- The shared trial number **095138 86363** asks callers whose number is not registered on your
  account for your PIN before the flow runs.

## 6. Test checklist (real calls)

1. Call the ExoPhone from a client's registered number → hear "Namaste <name> ji" + recording notice + menu.
2. Press **1** → CRM desk mobile rings; answer, talk, hang up → Call History shows *completed*, agent, duration.
3. Press **6** (no history) → CRM desk; on the call page record a transfer to Hiren as answered → call again within 3 days, press **6** → "Hiren assisted you recently…", press **1** → Hiren rings.
4. Enter **205#** → "Connecting you to Hiren … extension 2 0 5" → Hiren rings; let it ring out → CRM desk rings.
5. Make both miss → voicemail; leave a message → reminder on *Reminders*, recording on the call.
6. Click **Call** on a client → your mobile rings, then the client; client sees the office number → client calls back, presses **2** → you ring.
7. Call outside office hours → after-hours message + voicemail.
8. In Supabase, check `tc_provider_events` for any `rejected` / `failed` rows (every Exotel request is logged there with its outcome).

## 7. Maintenance job (`vercel.json` cron → `/api/cron/maintenance`)

Needs `CRON_SECRET` (Vercel sends it as `Authorization: Bearer …`). Each run:
- **WhatsApp reminders** that are due (see [whatsapp-reminders.md](whatsapp-reminders.md) for the 5-minute schedule).
- **Callers who hang up during the menu** — Exotel calls none of our URLs, so the job asks
  Exotel's Call Details API about inbound calls still open after 15 min and closes them
  (missed + callback reminder, or completed if they were connected), saving the recording link.
  The database job `tc-close-stale-calls` still closes anything left after 6 h.
- **Recordings** — copies Exotel recordings to Google Drive, in client → agent → date folders
  (Exotel keeps them ~6 months). See [recordings-google-drive.md](recordings-google-drive.md), which
  also covers the 10-minute run. Playback (`/api/recordings`) uses the Drive copy once it exists,
  otherwise streams Exotel's file through the server; URLs never reach the browser.

`vercel.json` schedules it daily (Vercel's free plan allows one run a day). On a Pro plan set
`"schedule": "*/15 * * * *"`.

## 8. Not covered yet

- **Sales line** (second ExoPhone) — Phase 4 of the spec.
