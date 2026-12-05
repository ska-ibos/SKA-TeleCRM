# IVR Menu page (2026-12-05)

Everything the phone menu does is set from the UI: **Admin → IVR Menu** (`/ivr-menu`, admins only;
others see it read-only).

## What you can do

- **Keys 1–9:** for each key choose what it does and the name spoken for it (English, optional Hindi):
  - **CRM desk:** rings the CRM desk (hold queue if all are busy);
  - **Missed-call callback:** rings whoever last called this caller, else the CRM desk;
  - **A department:** its sticky agent first, then the department team or the CRM desk
    (Settings → *No sticky for a department*);
  - **One person:** rings that person, then the CRM desk if they don't answer;
  - **Voicemail:** the caller leaves a message; a callback reminder is made.
  Add, remove and move options (*Add option*, the bin, the *Key* box). A key not in the menu is
  treated as a wrong key (re-prompt).
- **Start of the menu:** the sentence before the options, in English and Hindi.
- **What callers hear:** a live preview of the spoken menu in both languages, written from the
  options: "For GST, press 6." / "जी एस टी के लिए 6 दबाइए।" (Hindi name: the one you type, else the
  usual name for CRM desk / missed call, else the English name). Short forms (GST, MIS, ROC…) are
  spelled out on the phone.
- **Departments:** add a department (it has no key until an option points to it), rename it and
  choose its members (*Edit*), remove it (switched off and kept for call history; *Removed* →
  *Restore*). A department used by the menu can't be removed: change its key first.
- Fixed: **0** switches English/Hindi (wording in Settings → IVR messages) and an **extension**
  (2+ digits, then #) rings that person.

**Save menu** applies it from the next call. The new wording is recorded in the natural voice in
the background within a few minutes (until then that sentence uses Exotel's voice).

## How it works

- Table **`tc_ivr_options`** (migration `20261205000001_telecrm_ivr_menu`, applied as
  `telecrm_15_ivr_menu`): `digit` 1–9 (one active row per key), `action`
  (crm / missed_call / department / member / voicemail), `department_id`, `member_id`, `label`,
  `label_hi`, `is_active`. Saving switches the old rows off and adds the new set (never deleted).
- **`tc_departments.ivr_key` is optional** (same migration; approved 2026-12-05). It follows the
  menu: on save each department's key becomes the key that reaches it, or null, so "6 · GST" stays
  right on every screen (`deptLabel`). The 1–9 check and the per-tenant uniqueness stay.
- Until the menu is saved once, it is read from the departments' keys (the menu as it was).
- `Engine.handleInput` asks `menuOptionFor(store, key)` (`src/lib/services/ivr-menu.service.ts`).
- The spoken menu is saved as the greeting messages (`prompts.greeting_en` / `greeting`), plus
  `menu_intro_en` / `menu_intro`; Settings → IVR messages no longer shows the greeting box.
- API: `GET/PUT /api/ivr-menu` (Zod `ivrMenuSchema`), `POST /api/departments` (add,
  `departmentCreateSchema`), `PATCH /api/departments?id=` (rename / remove / restore).
- After changing the menu, refresh the emergency copy used when the database is slow:
  `npx tsx --env-file=.env scripts/ivr-snapshot.ts`, then deploy.

Tests: `tests/integration/ivr-menu.test.ts`.
