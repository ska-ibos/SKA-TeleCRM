# List pages: list + side preview

_Added 2026-11-28._

Clients, Call History, Reminders & Notes (both tabs) and Team → Members use one layout: a compact **list on the left** and a **preview of the picked item on the right**, like an email inbox. You see an item's details without leaving the list.

## How it works

| | |
|---|---|
| Pick an item | Click a row, or use **↑ / ↓** to move through the list (the preview follows) |
| Close the preview | **×** in the preview's top bar |
| Its own page | **Open full page** in the preview's top bar |
| Link to it | The picked item is in the URL as `?open=<id>`, so a reload keeps it and the link can be shared. Only a valid UUID is accepted; anything else is ignored (`src/lib/utils/open-param.ts`) |
| Switching tabs | Clears the picked item (Reminders and Notes share the page) |
| Phones / narrow screens | The preview replaces the list, with a **←** back button |
| Wide screens | The preview sticks under the top bar and scrolls on its own |

What each preview shows:

- **Clients:** the whole client page (details, phones, calls, notes, reminders, timeline).
- **Call History:** the whole call page (recording, transcript, notes, routing, transfer). It refreshes every 5 s while a call is live.
- **Reminders:** the reminder (due time, assigned to, source, WhatsApp status) with **Call now / Mark done / Cancel**, then the linked client.
- **Notes:** the full note (delete for the author or an admin), then the linked client, or the call for an unknown caller.
- **Team → Members:** details (availability, mobile, extension, CRM desk, SKA OS link, departments), **Edit / Deactivate / Delete** for admins, and the last 8 calls.

The client and call detail views size themselves with container queries (`@container`, `@4xl:`), so they use one column in the preview and three on their own page.

## Code

- `src/components/common/MasterDetail.tsx`: `MasterDetail` (layout), `MasterList` + `ListRow` (rows, arrow keys), `useOpenItem` (the `?open=` value).
- Lists and previews: `ClientList.tsx` (`ClientList`, `ClientPreview`), `CallList.tsx` (`CallList`, `CallPreview`), `RemindersPanel.tsx`, `NotesPanel.tsx`, `TeamManager.tsx`.
- `CallTable` is still used by Reports.
- Animation: `.preview-in` at the end of `src/app/globals.css`.
- Tests: `tests/unit/open-param.test.ts`.
