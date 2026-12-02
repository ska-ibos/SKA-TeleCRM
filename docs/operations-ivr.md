# Operations IVR

Scope: **Operations line only.** No Sales number, IVR, queue or workflow exists in this project.

## Prompts (editable in Settings)

The defaults are the spec's Hinglish wording (greeting, sticky offer "GST ke liye aapki pichhli baat Hiren se hui thi…", connecting, voicemail, after hours). The live database keeps the prompts saved there, so update them in **Settings → Routing & call messages → What callers hear (IVR messages)** to switch an existing setup to Hinglish.

## Greeting

On live calls the menu is preceded by the **known-caller welcome** ("Hello {name}!") for recognised clients, the **recording notice**, and the **language choice** (all editable in Settings; leave empty to skip).

## Language: English first, 0 for Hindi (2026-11-26)

Every call starts in the **main language** (Settings → *Main language*, default **English**):

> Hello Tapovan Impex! This call is being recorded. **Hindi mein baat karne ke liye 0 dabaiye.** Welcome to Single Key Advisory… For our CRM team, press 1…

- **0** switches the call to the other language. The menu replays in Hindi (no welcome or recording notice again), and everything after it uses the Hindi messages: re-prompt, sticky offer, connecting announcement, voicemail. Choosing a language does not use up the re-prompt. Pressing 0 again only replays the menu.
- **Any other key** (or none) keeps the call in English.
- **After hours** there is no menu, so the caller hears the after-hours message in the main language.
- Setting the main language to Hindi reverses this (Hindi first, 0 = English); then reword the language choice, e.g. "For English, press 0."

Storage: the language a caller switched to is kept on the call session (`tc_call_sessions.context.language`) and shows in the call trail ("Key 0 -> Hindi"). All messages live in the existing `prompts` setting: Hindi in `<key>`, English in `<key>_en`, plus `main_language` and `language_option`. No database migration was needed. An empty `language_option` turns the choice off, and 0 is then a wrong key. No change in Exotel: the replayed menu reuses the same Passthru → Switch → Gather loop as a wrong key.

> Welcome to Single Key Advisory. Enter the extension number, or press 1 for CRM desk, 2 if you missed our call, 3 for FA 360, 4 for Internal Audit, 5 for MIS, 6 for GST, 7 for Income Tax, 8 for Accounting, 9 for ROC.

## Key map

| Input | Department | Behaviour |
|---|---|---|
| 2–6 digits + `#` | Extension | Ring the mapped agent → CRM desk on busy/no-answer. Unknown extension = invalid input. Single keys need no `#` (the menu waits ~4 s after the last key) |
| 1 | CRM Desk | Jinofer (CRM queue) |
| 2 | Missed-call callback | Most recent outbound agent for this caller → CRM desk |
| 3 | FA 360 | Urja, Jenish, Prassana — sticky lookup |
| 4 | Internal Audit | Hiren, Shruti, Rajat, Prassana — sticky lookup |
| 5 | MIS | Urja, Prachi, Vilas — sticky lookup |
| 6 | GST | Sneha, Hiren, Shruti, Komal, Rajat — sticky lookup |
| 7 | Income Tax | Hiren, Shruti, Komal, Rajat — sticky lookup |
| 8 | Accounting | Hiren, Shruti, Komal — sticky lookup |
| 9 | ROC | Shruti, Rahul — sticky lookup |
| 0 | Language | Switches the call to the other language (default: English → Hindi, see above) |
| invalid / none | — | Re-prompt once, then CRM desk |

## Sticky sub-menu

> {Agent} assisted you recently. Press 1 to connect to {Agent}, or press 2 for the CRM desk.

- 1 → ring the agent; busy / no-answer / unavailable → CRM desk
- 2 or anything else → CRM desk

### How a sticky agent is set

The sticky agent for a department is **the last person who answered a call from this client (or this number) for that department and is a member of that department**, within `sticky_days` (default 3). They are set by:
- a department member answering the call (department group ringing, or a department key while ringing the group), or
- the CRM desk **transferring** the call to a department member who answers.

A CRM-desk person who answers but is **not in that department** does not become sticky (2026-11-25 live test: two MIS calls answered by Priyansh, who is in no department, so no sticky was offered). Put each person in their departments on **Team → Members** (Departments dropdown).

### Where to see sticky agents (2026-12-02)

- **Client page → Sticky agents:** the client's sticky agent for each department (name, extension, when they last spoke, valid until).
- **Sticky Clients** (sidebar, `/sticky`): an agent sees the clients they are sticky agent for (client, department, last spoke, valid until, **Call** button). Admins, managers and the CRM desk see everyone's and can pick one person.
- **Team → click a member:** "Sticky agent for N clients" with the first 10.
- **Incoming pop-up / call page:** the *Sticky agent* box at the top of the caller details.

All use the same rule as the IVR (latest answered incoming call per client, or per number for unknown callers, and department, answered by a current member of that department, within the sticky validity days; an inactive agent means no sticky agent): `stickyMap` in `src/lib/services/sticky-map.service.ts`, API `GET /api/sticky?client=|member=|mine=1|all=1` (exactly one; agents may only ask for themselves; `stickyFilter`). Tests: `tests/routing/sticky-map.test.ts`.

## Busy or offline: "your call is being redirected" (2026-11-27)

When the person the caller asked for (an **extension**, the **sticky agent** after pressing 1, or the **key 2** missed-call agent) is **Busy, Offline, inactive or has no phone number**, the caller hears the *Busy / redirected* message before the call goes to the CRM desk (or the department group):

> {name} is not available right now, so your call is being redirected to our team. Please stay on the line.
> (Hindi: "{name} abhi uplabdh nahi hain, isliye aapki call hamari team ko transfer ki ja rahi hai. Kripya line par bane rahiye.")

If the new person has an extension, the connecting announcement follows. Edit or empty it in Settings → What callers hear (*Busy / redirected*, both languages; only `{name}`, at most 300 characters). It is not said when the next member of the CRM desk or a department group is skipped, since the caller did not ask for them.

**Limit:** this works when TeleCRM already knows the person is busy (their availability in the top bar or on the Team page). If their mobile just rings out or is engaged, Exotel's Connect applet tries the next number itself, without going back to a Greeting, so nothing extra can be said there; the caller keeps hearing ringing.

## Hold queue and hold music (2026-11-27)

Settings → **Hold queue & hold music** (admins). Defaults: hold queue on, longest hold 120 s, TeleCRM soft chime (migration `20261127000004_telecrm_hold_tone` allows that value).

**When it starts:** the call has reached the CRM desk (key 1, a wrong key or no key, or after a busy/missed extension, sticky agent, key 2 or department team) and **nobody on the desk is free**. That means every desk member is Busy, or every free one has already been rung and missed.

**What the caller hears:**
1. If nobody was free from the start, before the first ring: the *On hold (everyone busy)* message, after the *Busy / redirected* message if one applies.
   > All our team members are on other calls right now. Please stay on the line, and we will connect you to the next available person.

   It is editable in both languages, with no placeholders and at most 300 characters. Leave it empty for music only. If the hold starts after the desk already missed the call, there is no Greeting step left, so the music just carries on.
2. **Hold music** while each phone rings.

**Who is rung:** the CRM desk members in turn, free people first and never the same person twice in a row. Busy members are rung too: they may be finishing another call, and the call waits on their phone. **Offline members are never rung.** The call shows as *queued* ("on hold · ringing …") on the dashboard, and the person being rung gets the usual pop-up and ringtone.

**When it ends:** someone answers (a normal answered call, which also counts for sticky agents and reports), or the caller hangs up (missed call plus callback reminder), or the **longest hold** (30–600 s) passes. A ring limit also ends it: one ring per 20 s of the longest hold, at least 2, so numbers that fail at once cannot loop. Either way the call then goes to voicemail and gets a callback reminder. Every hold ring is written in the call trail ("hold ring 2 … still on hold (45 s)").

**One-person CRM desk:** Exotel stops when two number lookups in a row return the same number. So a desk of one person can only be held if that person was not the last one rung. If they just missed the call, it goes to voicemail. Put at least two people on the CRM desk for a real hold queue.

**Hold music** is sent in every Connect answer (`music_on_hold`), so it also plays while an extension or a department member rings:

| Setting | Exotel `music_on_hold` |
|---|---|
| **TeleCRM soft chime (default since 2026-11-27)** | `custom_tone` + `<APP_BASE_URL>/api/exotel/hold-tone.wav`: a calm 16-second chime melody that TeleCRM generates itself (8 kHz mono WAV, `src/lib/telephony/hold-tone.ts`), so callers never sit in silence while phones ring. **Listen** in Settings. Without an https `APP_BASE_URL` it falls back to Exotel's music. The file is public on purpose (Exotel fetches it without a token; it holds nothing private) |
| Exotel hold music | `default_tone` |
| Normal ringing tone | `operator_tone` |
| My own music file (link) | `custom_tone` + the link. It must be https and end in .wav or .mp3; Exotel recommends 8 kHz, 16-bit, mono WAV. An invalid link falls back to Exotel's music |

A custom file can include a spoken line, such as "Thank you for staying on hold", recorded over the music. That is the only way to repeat a message during the hold, because nothing else can be said while the Connect applet is ringing.

**Why not Exotel's "Queue the caller?" switch:** Exotel's own queue only works when the Connect applet dials an Exotel user group (it queues when the group's users are busy on Exotel calls). TeleCRM's Connect applets get their numbers from a link, and in that mode the switch is ignored. Storage: routing config key `hold_queue` (migration `20261127000001_telecrm_hold_queue`); the session keeps `context.hold = { since, rings }`.

## Office hours

**The after-hours message follows the hours (2026-11-27).** The message uses `{days}`, `{opens}` and `{closes}`, which are filled in from Settings → Office hours each time a caller hears it. Change closing time to 18:00 and callers hear "…Monday to Saturday, 10 AM to 6 PM" (Hindi: "Somvaar se Shanivaar, subah 10 baje se shaam 6 baje tak"). You don't need to edit the text.
- Settings shows **Callers hear:** under each after-hours box. It updates as you change the hours, even before saving.
- Days are spoken as ranges ("Monday to Friday"), lists ("Monday, Wednesday and Friday") or "every day". Times are spoken as "6 PM" or "9:30 AM"; in Hindi as "shaam 6 baje" or "subah 9 baj kar 30 minute".
- Messages saved before this change with the old fixed "10 AM to 7 PM" wording are read as the new default, so they follow the hours too. That was the live database on 2026-11-27, which already had 18:00 as closing time but still said 7 PM. A message you wrote yourself is never changed. Use the three placeholders in it if you want it to follow the hours.
- The new Hindi default no longer says "Beep ke baad apna sandesh chhodiye", because the trial account records no voicemail.
- Code: `src/lib/utils/office-hours-text.ts` (`fillOfficeHours`); old-wording upgrade in `upgradePrompts` (`src/lib/constants`). Only these three placeholders are allowed in the after-hours message.

Monday–Saturday, 10:00–19:00, Asia/Kolkata. Outside these hours the after-hours message plays, the caller may leave a voicemail, and a callback reminder is created for the CRM desk, due at the next opening time.

## CRM desk unavailable

If the CRM desk is busy/offline or does not answer, the caller is put on **hold** (see above) when the hold queue is on. When it is off, or the hold ends, the call goes to voicemail and a **missed-call reminder** is created, so no call is lost.
