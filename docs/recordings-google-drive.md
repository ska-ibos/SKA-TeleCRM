# Call recordings on Google Drive

Every Exotel call recording and voicemail is copied to a Google Drive folder you choose:

```
<your folder>/
  Rahul Client/
    Hiren/
      2026-11-23/
        2026-11-23 14-05 inbound +919800000001 a1b2c3d4.mp3
        2026-11-23 17-40 outbound +919800000001 e5f6a7b8.mp3
    Voicemail/
      2026-11-23/ ...
  Unknown caller +919811111111/
    No agent/ ...
```

- **Client**: the client's name, or `Unknown caller <number>` if the number did not match a client.
- **Agent**: who talked to the client. For inbound calls that's the agent who answered, and for outbound calls the agent who placed the call. Voicemails go under `Voicemail`, and calls nobody answered under `No agent`.
- **Date**: the call's date in the office time zone (Settings → office hours, default Asia/Kolkata).
- Folders are created on demand. The 8 characters at the end of the file name are the recording's id in TeleCRM.

Recordings stay private. TeleCRM plays them from Drive through the server, under the same rules as before (admin, the department's manager, or the agent on the call), so nobody gets a Drive link from the app. Anyone you share the Drive folder with can open the files there, so share it only with the people who should hear them.

Recordings copied to Supabase Storage before the switch stay there and still play. Nothing is deleted.

Code: `src/lib/storage/google-drive.ts` (Drive client) and `archiveRecordings` in `src/lib/services/recording.service.ts`.

## 1. Google setup (once)

You need **Google Workspace**, because the folder must be on a **Shared Drive**. A service account has no storage of its own, so it cannot upload into anyone's My Drive.

1. **Google Cloud Console** → create a project (or pick one) → *APIs & Services → Library* → enable **Google Drive API**.
2. *IAM & Admin → Service accounts → Create service account* (e.g. `telecrm-recordings`). No roles are needed.
3. Open the service account → *Keys → Add key → Create new key → JSON*. A `.json` file downloads. Keep it safe, because it is the password.
   If key creation is blocked by an organisation policy (`iam.disableServiceAccountKeyCreation`, which Google enforces by default), someone with **Organization Policy Administrator** on the organisation must override it **for this project only**: project picker → the project → *IAM & Admin → Organization Policies → Disable service account key creation → Manage policy → Override parent's policy → Enforcement Off*. A Workspace super admin can grant themselves that role at organisation level; it is never offered at project level. (SKA: done for `telecrm-515905`.)
   Also enable the **Google Drive API** in the same project. Otherwise the check fails with "Google Drive API has not been used in project …".
4. **Google Drive** → *Shared drives* → create one (e.g. `TeleCRM`) or use an existing one. Optionally create a folder inside it (e.g. `Call recordings`).
5. Shared drive → *Manage members* → add the service account's email (`telecrm-recordings@<project>.iam.gserviceaccount.com`) as **Content manager**.
6. Open the folder (or the Shared Drive itself) and copy the id from the address bar: `https://drive.google.com/drive/folders/<THIS PART>`.

## 2. Server settings (Vercel → Environment Variables)

| Variable | Value |
|---|---|
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON` | The whole contents of the JSON key file. Base64 of the file also works (`base64 -w0 key.json`) |
| `GOOGLE_DRIVE_FOLDER_ID` | The folder id from step 6, or the whole folder link |

Both values are validated when they're used. If one is wrong, **Settings → System** shows *setup problem* and names the variable and what's wrong with it, never its value. The checks: the key must be a service-account key with a `…gserviceaccount.com` email, a private key and a Google token address; the folder must be a Drive id or a `https://drive.google.com/…` link. Downloads must be audio of at most 100 MB, and ids returned by Google are checked before they're stored.

Redeploy, then go to **Settings → System → Check Google Drive**. It confirms that the server can sign in, that the folder is on a Shared Drive and that it can add files. If something is wrong, it tells you what.

## 3. When recordings are copied

**On the office PC (`npm start`), this happens by itself (2026-11-27).** When TeleCRM starts, it runs a background job (`src/instrumentation.ts` → `src/lib/jobs/background.ts`). It copies new recordings to Drive, then transcribes them (when `GROQ_API_KEY` is set):
- every **3 minutes** (`BACKGROUND_JOBS_MINUTES`, 1–60), first run 30 s after start;
- plus one extra run **about 90 s after a call ends** and Exotel sends its recording link;
- runs never overlap, and failures (e.g. Exotel hasn't finished the file) are retried on the next run;
- the server window logs a `[jobs] …` line only when something was copied or failed;
- `BACKGROUND_JOBS=off` turns it off. It is off on Vercel, which needs the schedule below.

Before this existed nothing ran the copy, which is why the recordings from 26–27 Nov were not on Drive. They are copied on the first run after TeleCRM restarts.

**Deleted folders:** TeleCRM looks up every folder again on each run, so if you delete a client, agent or date folder (or move it to the bin), the next recording creates it again. Before 2026-11-27 a running server remembered the old folder id and would have uploaded into the deleted folder. Recordings already copied into a folder you delete can no longer be played from Drive; their files are gone with the folder. Don't delete the main folder (`GOOGLE_DRIVE_FOLDER_ID`): then every run fails with "Opening the recordings folder failed" until you set a new one.

**On Vercel (or another schedule):** `/api/recordings/archive` copies up to 10 new recordings per run. It needs `CRON_SECRET`, like the reminder sender. The daily `/api/cron/maintenance` job also copies recordings, but on Vercel's free plan that is once a day, so schedule the frequent run from the database:

```sql
-- run once in the Supabase SQL editor (replace both placeholders)
create extension if not exists pg_net;
select cron.schedule('tc-archive-recordings', '*/10 * * * *', $$
  select net.http_post(
    url     := 'https://<APP_BASE_URL>/api/recordings/archive',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    body    := '{}'::jsonb);
$$);
```

To stop it: `select cron.unschedule('tc-archive-recordings');`

## How copying works

- Exotel sends a recording link when a call or voicemail ends. The next run downloads the file and uploads it to Drive, then saves the Drive file id on the recording (`storage_path = gdrive:<id>`). No database change was needed.
- If Exotel has not finished the file yet, or Drive is unreachable, the recording is retried on the next run. A retry first looks for the file it may already have uploaded, so a crash between upload and save does not create a second copy.
- If two runs ever overlap and create the same folder, both use the older one. The empty duplicate can be removed by hand.
- If a caller is linked to a client later, recordings already copied stay in the `Unknown caller …` folder. New ones go to the client's folder.
- Moving or renaming files inside Drive is fine, because TeleCRM finds them by id. Deleting one in Drive means it can no longer be played in TeleCRM.
