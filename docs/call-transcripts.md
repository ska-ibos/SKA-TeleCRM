# Call transcripts (Groq Whisper or Google Gemini, free)

_Added 2026-11-27._ Every call recording and voicemail gets a written transcript. It appears under the recording on the call page and is saved as a `.txt` next to the recording on Google Drive.

## Choose a provider

Both are free and give the same result on the call page and on Drive. Set **one** key.

| | Groq (Whisper) | Google Gemini (added 2026-11-28) |
|---|---|---|
| Key | `GROQ_API_KEY` from console.groq.com | `GEMINI_API_KEY` from **aistudio.google.com/apikey** |
| Sign-up | email or Google; some accounts are refused with `signup_blocked` (ours was, 2026-11-28, also in a private window) | any Google account |
| Longest call | 25 MB (about 25 min) | 14 MB (about 15 min; audio is sent inline, Google caps a request at 20 MB) |
| Requests | 2 per Hindi call with `both` | 1 per call (transcript and English together) |
| Free limits | about 8 h of audio a day | per-minute and per-day request limits of the free tier (enough for an office's calls); over the limit = "free-tier limit", retried later |
| Privacy | audio goes to Groq (USA) | audio goes to Google. **On the free tier Google may use the content to improve its products** and people may review it. Use a paid (billing-enabled) key, or Groq, if client calls must not be used that way |

Choice: `TRANSCRIPT_PROVIDER=groq|gemini`. Without it, whichever key is set is used (Groq first when both are). `GEMINI_MODEL` is optional (must start with `gemini-`). Without it TeleCRM tries `gemini-3.5-flash`, then `gemini-3.8-flash`, then `gemini-flash-latest`, moving on when Google answers 404 (model retired) or 503 (busy). On 2026-11-28 a new key got 404 "no longer available to new users" for `gemini-2.5-flash` and 503 for `gemini-3.8-flash`; `gemini-3.5-flash` worked. A model set in `GEMINI_MODEL` is used alone, and a 404 says to change or remove it.

### Gemini setup

1. Open **aistudio.google.com/apikey**, sign in with a Google account, and click **Create API key**.
2. In `.env`: `GEMINI_API_KEY=AIza...` and `TRANSCRIPT_LANGUAGE=both`. No quotes.
3. Restart TeleCRM. Settings → System shows `Gemini · as spoken + English`.

Gemini is asked for JSON (`responseSchema`): `language` and `lines` of `{ start "mm:ss", text, english }`, turned into the same `[mm:ss]` lines. Hindi is written in Devanagari, Hinglish in Latin letters. The key goes only in the `x-goog-api-key` header (never in the URL) and never appears in errors.

## Setup (one time, Groq)

1. Sign up at **console.groq.com**. It's free, with no card. Under **API Keys**, create a key.
2. Add it to the server's `.env` (never commit it, never paste it in chat):
   ```
   GROQ_API_KEY=gsk_...
   TRANSCRIPT_LANGUAGE=both
   ```
   - `both` (default): as spoken, plus an English translation. The translation is skipped when the call was already in English.
   - `original`: as spoken only.
   - `english`: English translation only.
3. Restart TeleCRM. **Settings → System → Call transcripts** shows `Groq · as spoken + English`, or names what is wrong with the setup (e.g. "TRANSCRIPT_LANGUAGE must be one of …").

Without `GROQ_API_KEY` or `GEMINI_API_KEY`, transcripts are simply off. The call page says so, and nothing else changes.

## When transcripts are made

- **On the call page:** a recording without a transcript is sent for transcription as soon as someone who may hear it opens the call. It shows "Making the transcript…" and then the text, usually within a minute. If the recording isn't on Drive yet, it is copied there first, so the transcript lands next to it.
- **In the background:** `/api/recordings/archive` (and the daily maintenance job) copies new recordings to Drive, then transcribes up to 3 (5 in maintenance) per run. This needs the 10-minute schedule from [recordings-google-drive.md](recordings-google-drive.md) §3, which is not set up yet. Until then, opening the call page is what starts it.
- **Failures** (e.g. Exotel hasn't finished the recording file yet, Groq's free limit is reached) are kept with their reason. The background job retries up to **8 times with growing waits** (2, 10, 30, 60 minutes, then 3, 6, 12 hours; `transcriptRetryDue`), so a used-up free-tier limit or a slow answer has time to clear. Until 2026-12-01 it retried 5 times in a row, about 10 minutes in all, and some calls were left with no transcript for good (free-tier limit, a timeout, the retired Gemini model). With Gemini's default model list, a free-tier limit (429) on one model moves on to the next model, which has its own quota. **Try again** on the call page always works.
- **Concurrency:** one recording is only ever sent to Groq once at a time. Whoever starts first marks it `working`, and others wait. A `working` mark older than 10 minutes is treated as a crashed run and taken over.

## What you see

On the call page, under each recording:
- the transcript with `[mm:ss]` times, so you can find the spot in the recording;
- **As spoken / English** tabs, the detected language, and a "saved on Drive" badge;
- a copy button.

Transcripts follow the recording's access rule: only people who may hear a recording may read its transcript.

On Drive, the file `Client / Agent / Date / <same name as the recording>.txt` contains the client, number, agent, date and language, then the transcript(s).

## Limits (Groq free plan)

- Files up to **25 MB**: a dual-channel MP3 of about 25 minutes. Longer calls fail with a clear message.
- About **2 hours of audio per hour** and **8 hours per day**, 20 requests a minute. With `both`, a Hindi call uses 2 requests (transcription plus translation). Over the limit, the transcript fails with "free-plan limit" and is retried later.
- Speech recognition makes mistakes, especially with names, numbers and fast Hinglish. The page and the `.txt` say so.
- Agent and client are not labelled separately. Whisper hears the call as one conversation.

**Privacy:** the call audio is sent to Groq (USA) for transcription. The key is only sent to `api.groq.com`, never logged, and never shown in error messages.

## Code and storage

| | |
|---|---|
| Providers | `src/lib/transcription/groq.ts` (`transcriptConfig`, `transcriptProblem`, provider choice, `transcribe` dispatch, Groq client, `formatSegments`); `src/lib/transcription/gemini.ts` (Gemini client) |
| Jobs | `src/lib/services/recording.service.ts`: `transcribeRecording` (one, with claim and retry), `transcribeRecordings` (batch), `transcriptFile` (the `.txt`), `recordingAudio` (Drive copy, else the Exotel file, else old Supabase Storage) |
| API | `POST /api/recordings/transcribe` `{ recording_id, retry? }`. The caller must be allowed to hear the recording; returns 503 with the reason when transcripts are not set up |
| UI | `src/components/calls/RecordingTranscript.tsx` on the call page; status in Settings → System |
| Database | columns on `tc_recordings`: `transcript`, `transcript_en`, `transcript_language`, `transcript_status` (null / working / done / failed), `transcript_error`, `transcript_attempts`, `transcript_updated_at`, `transcript_drive_path`. Migration `20261127000003_telecrm_recording_transcripts` (applied 2026-11-27 as `telecrm_09_recording_transcripts`) |
| Tests | `tests/integration/call-transcripts.test.ts` (Groq, Exotel and Drive faked), `tests/unit/gemini-transcripts.test.ts` (Gemini faked) |
