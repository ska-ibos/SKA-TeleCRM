# Spec v1.1 compliance check (2026-11-25)

Source: `SKA_TeleCRM_All_Three_Merged (2).pdf`, held by the owner and not in the repo. It contains three documents:
- pages 1–16: early drafts (WebRTC softphone, menu 1/2/3). **Superseded.**
- pages 17–20: the plain-language overview and the "Smart IVR Requirement" sheet (1 July 2026).
- pages 21–42: the **Developer Build Specification v1.1**, the document to build against, including Addendum A from the Exotel meeting.

Owner decisions that override the spec: **no Sales line**; **agents may view all clients** (the spec said only their own); recordings go to **Google Drive only**; **3-day sticky** kept as specified (no manual or custom sticky).

## Built as specified
| Spec | Where |
|---|---|
| §5.1 menu: extension + #, 1 CRM, 2 missed call, 3–9 departments, greeting by name, recording notice | `routing.engine.ts`, `exotel.flow.ts`, Settings → Prompts |
| §5.2 sticky offer naming the agent, 1 = agent / 2 = CRM | `handleStickyChoice`, Gather (dynamic URL) |
| §4.13 / §6.5 sticky per client + department, 3 days, inclusive boundary, answered calls only, a fresh call resets it | `sticky-agent.service.ts` (`sticky_days` = 3) |
| §7 sticky learned from a CRM transfer | `transferCall` / `completeTransfer` |
| §12 wrong key / no input: re-prompt once, then CRM | `max_reprompts` = 1; Exotel's Gather repeats once, then the `noinput` step |
| §12 busy / no answer → CRM → voicemail + reminder | `handleDialResult`, Connect re-fetch |
| §5.4 after hours → message + callback reminder | `office_hours` (Mon–Sat 10–19 IST) |
| §6.8 click-to-call with the ExoPhone as caller ID | `/api/call/outbound` |
| §8.3–8.6 tags (with client filter), notes, reminders (in_app / whatsapp / both), call history | CRM pages |
| §8.8 screen-pop: tags, notes, recent calls, sticky per department, last outbound; **call note box**; ringtone + desktop notification "You are getting a call" (2026-11-27) | `IncomingCallScreen`, `CallerContext`, `CallNoteBox`, `src/lib/utils/alerts.ts` |
| §8.9 reports: per department / agent, sticky-hit rate, missed, after hours, voicemails | `report.service.ts` |
| §3 / §13 roles enforced in the API + RLS; shared-secret webhook token | `access.service.ts`, `webhook.ts` |
| Addendum A.3: Exotel's native sticky not used | Connect applet: sticky-agent off |

## Different from the spec (on purpose)
| Spec | Now | Why |
|---|---|---|
| `parallel_ring_max` 5 | 1 (Settings) | Exotel parallel ringing is a paid add-on |
| §12 unknown caller → always CRM | Sticky and key 2 also match on the caller's number | A caller not yet saved as a client still reaches their agent |
| §4.13 key 2 = last **answered** outbound | Last outbound, answered or not | The client is returning a call they *missed* (Smart IVR sheet: "last dialled out") |
| §8.1 merge duplicate clients | Not in TeleCRM | Clients belong to SKA OS (read-only here) |

## Not done / not configured
| Item | State |
|---|---|
| §14 Exotel flow falls back to the CRM desk when the server errors | **Not wired.** The Passthrus' "URL returns anything else" exits are empty |
| §5.4 voicemail **recording** | Trial account has no Voicemail applet. Message + reminder only |
| §13 IP allow-list on Exotel webhooks | Only the shared token |
| §8.7 recording archive | Code done (Google Drive); not configured |
| §11.2 WhatsApp (SendBuddy) | Code done; not configured |
| §14 latency (warm functions, region) | Running locally through a tunnel; not deployed |
| Live tests still to do | Click-to-call, key 2, sticky offer after a transfer, busy → CRM fallback, after hours |
