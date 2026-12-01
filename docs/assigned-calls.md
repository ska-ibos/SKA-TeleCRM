# Assigned calls and reminder phone numbers

_Added 2026-11-30._ Migration `20261130000001_telecrm_reminder_phone_call_assignments` (applied to the shared database as `telecrm_11_reminder_phone_call_assignments`): one nullable column and one new `tc_` table, nothing dropped or rewritten.

## Assign a call to a colleague

On any call's page (Call History → open a call) there is **Assign this call**: pick a colleague, write a note ("Please call them back about the GST notice"), **Assign to …**.

- **Who can assign:** anyone who may open the call. Not to yourself, only to active team members, and not twice to the same person while the first one is still open.
- **What the colleague gets:** the call appears under **Assigned Calls** in the menu (with a gold count of open ones, refreshed every 30 s), with the note, who assigned it, the caller and number, date, length and agent, and whether there is a recording and a transcript. **Open call** shows everything: details, routing, notes, the **recording** and the **transcript**. Being assigned a call gives access to that call even if the colleague had nothing to do with it (`access.service.ts`: assigned calls join the agent's visible calls and `canHearRecording`).
- **Done:** the colleague (or whoever assigned it, or a manager) marks it **Done**, or **Reopen**s it. A done assignment leaves the open list, but the colleague can still open the call.
- **Assigned Calls page:** tabs *Assigned to me*, *Assigned by me*, and *All* (admins, CRM desk, managers), each with Open / Done / All.
- The call page lists every assignment of the call with its note and status.
- **Recording & transcript on the card (2026-12-01).** Each card on the Assigned Calls page has a **Recording & transcript** button that opens the call's recordings (player) with their transcripts right there, without opening the call page (`CallMedia.tsx`, loads `/api/calls?id=` only when opened). Cards without a recording say "no recording".
- **The assigner is told when it is completed (2026-12-01).** When the colleague marks it **Done**, the person who assigned it gets, within 30 s: a card at the bottom right ("Sneha completed the call you assigned: Tapovan Impex", with their note, **Open call** / **OK**), a chime, a Windows notification when TeleCRM is in the background (if desktop alerts are on), and a green **✓ n** on **Assigned Calls** in the menu. **OK**, **Open call** or opening *Assigned by me* marks it seen. Reopened and done again: told again. Marking your own assignment done yourself sends no notice. Stored as `done_seen_at` on `tc_call_assignments` (migration `20261201000001_telecrm_assignment_done_seen`, applied as `telecrm_12_assignment_done_seen`). API: `GET /api/calls/assigned?box=by_me&unseen=1`, `POST /api/calls/assigned { ids }` (at most 100, only your own). Code: `AssignmentDoneNotice.tsx`, `markAssignmentsSeen`.

API: `POST /api/calls/assign { call_id, assigned_to, note? }` (note at most 1000 characters), `GET /api/calls/assigned?box=to_me|by_me|all&status=open|done`, `PATCH /api/calls/assigned { id, status }`. Table `tc_call_assignments` (`call_id`, `assigned_to`, `assigned_by`, `note`, `status` open/done, `done_at`), one open row per call and person (unique index, and checked in the service), RLS on, service role only. Code: `src/lib/services/call-assignment.service.ts`, `src/components/calls/AssignCallBox.tsx`, `src/components/calls/AssignedCallsPanel.tsx`, page `src/app/(dashboard)/assigned/page.tsx`. Tests: `tests/integration/call-assignments.test.ts`.

## Phone number on a reminder

**New reminder** has **Phone to call back**: type any number (98765 43210, +91 98765 43210…), or start typing a client's name or a few digits and pick from the dropdown: the client's own numbers (when the reminder is made from a client page), matching clients, and recent callers. **Call now** dials this number first; when it is empty, it dials the reminder's call's number or the client's primary number, as before. The number shows in the reminder list and details.

Validation: the same phone rules as everywhere (`phoneSchema`, stored as +91…); the database also checks the E.164 form (`tc_reminders_phone_e164`). Suggestions: `GET /api/phones?q=&client_id=` (`src/lib/services/phone-suggest.service.ts`, at most 20).
