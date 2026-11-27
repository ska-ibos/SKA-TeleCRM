# Reminders & Notes (live)

The **Reminders & Notes** page (sidebar) has two tabs:

- **Reminders**: who to call back and when. TeleCRM adds one automatically for an after-hours call, a voicemail or a missed call. Staff add their own ("Call Mehta on Friday about the GST notice"). Pending reminders can also go out on WhatsApp ([whatsapp-reminders.md](whatsapp-reminders.md)).
- **Notes**: everything written about clients and calls, searchable.

## Live behaviour (2026-11-26)

| What | How |
|---|---|
| **Live list** | The Reminders tab re-reads every 20 s and when the window gets focus. Pending reminders are grouped **Overdue / Today / Upcoming** (browser time). Overdue items move on their own every minute. |
| **Overdue badge** | Red count on *Reminders & Notes* in the sidebar: the signed-in member's overdue pending reminders. An admin without a team member sees all of them. |
| **Due alerts** | `LiveRemindersProvider` (in `DashboardLayout`) polls pending reminders every 20 s and checks every 15 s. When one falls due, it shows an alert card (bottom left) with **Call now** and plays a short chime. If the user is in another tab or app and clicked *Enable alerts* (top bar) or *Enable desktop alerts* (this tab), it also shows a desktop notification. The same permission is used for the incoming-call alert (README, "Incoming-call alert"). Sounds and notifications live in `src/lib/utils/alerts.ts`. Each reminder alerts once per browser session (`sessionStorage`). Up to 3 cards show; the rest are summed in "+N more due". |
| **Call now** | `POST /api/reminders/{id}/call` (`calls:outbound`; staff, or the reminder's assignee or creator). Exotel rings **the signed-in agent's mobile first**, then the client, using the same click-to-call as the client page. The number is the caller on the reminder's call, otherwise the client's primary number. It fails with a clear message when the login has no team member or there is no number. Body: `{ idempotencyKey, result? }` (`result` only in simulation mode). |
| **Auto-done** | The call is stored on the reminder (`callback_call_id`). When the client answers (Exotel status callback, or the simulator), `completeOutbound` → `completeCallbackReminders` marks it **done** and audits `auto_done`. If the client doesn't answer, the reminder stays pending and shows "called back". A failure here never fails the call. |

**Database:** migration `supabase/migrations/20261126000002_telecrm_reminder_callback.sql` (one nullable column and an index, additive) was **applied to the shared database on 2026-11-26** as `telecrm_06_reminder_callback`. Without it, *Call now* fails when it saves the link, and auto-done is skipped.

Code: `src/components/reminders/LiveReminders.tsx` (provider, alerts, `CallBackButton`), `RemindersPanel.tsx`, `src/app/api/reminders/[id]/call/route.ts`, `src/lib/services/reminder.service.ts`. Tests: `tests/integration/reminder-callback.test.ts`.
