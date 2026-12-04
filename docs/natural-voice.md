# Natural IVR voice (2026-12-02)

> **Voice since 2026-12-04: Microsoft Edge "Neerja" (free).** The office wanted a free voice, so
> clips are now made by the Microsoft Edge Read Aloud neural voice `en-IN-NeerjaNeural`
> (`src/lib/voice/edge-tts.ts`, packages `msedge-tts` + `mpg123-decoder`, MP3 -> 8 kHz WAV).
> No key, no billing. **Caveat:** it is an unofficial service (the one behind Edge's Read Aloud),
> not offered for business use; Microsoft may block it any day, and then calls fall back to
> Exotel's voice. Settings: `VOICE_PROVIDER` = `edge` (default) or `gemini`; `EDGE_TTS_VOICE`
> (default `en-IN-NeerjaNeural`; e.g. `en-IN-PrabhatNeural` for a male voice). Edge clips use
> `v3` keys, so switching voice remakes them automatically. Gemini (below) stays available.

> **Status 2026-12-04 (later): ON for the whole call.** The office wants a voice other than Exotel's for the entire call. Exotel's Greeting applet can only read text or play a fixed file, so every Greeting in flow 1374245 that read `/api/exotel/flow/prompt` is replaced by a **Gather used as a player** with the URL `/api/exotel/flow/say`: `Flow.say` returns the same words as `prompt`, as audio (one clip per sentence, `splitSentences`), `max_input_digits` 1, `input_timeout` 1, `repeat_menu` 0, and all three Gather exits continue to what followed the Greeting. The warm-up job also prepares those sentences for every person (connecting, not available, transfer) plus hold, voicemail, after hours and goodbye. `EXOTEL_MENU_VIA_GREETING=off` (the menu is a Gather again, so keys work while it plays). **Gemini billing is needed**: the free allowance makes only ~10-15 clips a day and a call needs ~150 different sentences; until they exist those parts fall back to Exotel's voice.
>
> **Flow 1374245 as built 2026-12-04:** Switch Case `a79b16` menu/sticky -> Gather `a169ff7` again (Greeting `a8e386d` no longer used). The 11 Greetings that read `/flow/prompt` were replaced by Gather players (dynamic, `/flow/say`, 1 digit, 1 s, no repeat, all exits = what followed the Greeting): aee7100->a1c8ec4 (dial), a5883a7->ac77e02 (voicemail), a23f3a6->a89ac1a, ab83ee0->a7403eb, a1b1ab6->a5764d3, ae8ab52->a6197be, afd6a42->a3decc9, ac2789d->a7758e3, abf7afc->a5c8994, a543435->acb7ec5, a51f3a1->a84dc18. The players hang off Switch Case cases p1-p11 (only so the editor keeps them; TeleCRM never returns those values). To go back: point the references at the old Greetings again (they are still in the flow, unreferenced).
>
> **Blocked on Gemini billing (2026-12-04):** the key's free text-to-speech quota returns 429; 160 sentences are needed. Until billing is on, every part falls back to Exotel's Gather voice.
>
> Earlier status 2026-12-04: OFF. After a test call the user chose Exotel's own voice for the whole call (one voice from start to end), so `EXOTEL_NATURAL_VOICE=off` in Vercel. Nothing else changed; set it to `on` and redeploy to use the Gemini voice again (the Greeting-applet messages would still be in Exotel's voice).

Callers used to hear Exotel's robotic text-to-speech. TeleCRM now makes the audio itself with
**Gemini text-to-speech** (a warm female voice, "Sulafat") and gives Exotel a WAV file to play.

## How it works

- Every sentence of the IVR menu step (Gather) is a **clip**: welcome by name, recording notice,
  the menu (first time, after 0, after a wrong key), the re-prompt, the "you last spoke with …"
  offer and the per-department sticky offer.
- Clips are made once and kept in the private Supabase Storage bucket **`tc-voice`**
  (`<20-hex-hash>.wav`, 8 kHz 16-bit mono, the format Exotel plays). The hash covers the words
  and the voice, so editing a message in Settings makes a new clip automatically.
- `Flow.gather` answers `gather_prompt: { audio_url }` with `/api/exotel/voice/<k1>-<k2>….wav`:
  the clips joined with a short pause (public route like the hold tone; names are unguessable).
- **Never blocks a call:** if any clip of a prompt is missing it is made right away within 2.5 s
  (Exotel waits at most 5 s); if that takes longer, or anything fails, that call uses the text
  and Exotel's own voice, and the clip is ready for the next call.
- **Only the words are sent to Gemini.** A style instruction in front ("Say in a warm, friendly voice…") was sometimes read out aloud on calls, so it was removed (clip keys `v2`, 2026-12-02); the voice itself is warm.
- **Warm-up:** the background job (every 2 minutes, `/api/cron/jobs`) makes up to 20 missing
  clips per run from `voiceTexts()` (menus, re-prompt, offers for every active member with a
  mobile, both languages), so they are ready before callers need them. A welcome by client name
  is made on that client's first call.
- Short forms (MIS, ROC) are spelled out before speaking, as for Exotel's voice.

Not covered yet: the Greeting applet messages ("connecting you to …", hold, voicemail,
after hours) and the transfer announcement still use Exotel's voice: those applets take text
from TeleCRM, not audio.

## Settings (Vercel → Environment Variables)

| Variable | Value |
|---|---|
| `EXOTEL_NATURAL_VOICE` | `on` = use on calls; `warm` = only prepare clips; unset/other = off |
| `GEMINI_API_KEY` | already set for transcripts |
| `APP_BASE_URL` | already set (https address Exotel fetches from) |
| `GEMINI_TTS_VOICE` | optional, default `Sulafat` (warm female); falls back to `Kore` |
| `GEMINI_TTS_MODEL` | optional; default = the first text-to-speech model the key offers |

To go back to Exotel's voice: set `EXOTEL_NATURAL_VOICE` to `off` and redeploy.
If Gemini's free quota runs out (429), calls simply use Exotel's voice until it resets; turn
on billing in Google AI Studio to avoid that.

Code: `src/lib/voice/` (`wav.ts`, `gemini-tts.ts`, `voice.service.ts`, `voice-warm.ts`),
`src/app/api/exotel/voice/[file]/route.ts`, `Flow.gather`. Migration
`supabase/migrations/20261202000001_telecrm_voice_bucket.sql` (applied as `telecrm_13_voice_bucket`).
Tests: `tests/unit/natural-voice.test.ts`, `tests/routing/voice-warm.test.ts`, `tests/integration/exotel-flow.test.ts`.
