-- =====================================================================
-- SKA TeleCRM — call transcripts (2026-11-27).
-- Additive only: nullable columns (plus one counter with a default) on
-- tc_recordings, with checks. Nothing is dropped or rewritten.
--   transcript            what was said (Groq Whisper, language as spoken)
--   transcript_en         English translation (Whisper translate), when wanted
--   transcript_language   language Whisper detected ("hindi", "english", ...)
--   transcript_status     null = not yet | working | done | failed
--   transcript_error      why the last try failed (no secrets)
--   transcript_attempts   failed tries; automatic retries stop after 5
--   transcript_updated_at when the status last changed (stale "working" claims are retried)
--   transcript_drive_path "gdrive:<file id>" of the .txt copy next to the recording on Drive
-- Idempotent: safe to run more than once.
-- =====================================================================

alter table public.tc_recordings
  add column if not exists transcript            text,
  add column if not exists transcript_en         text,
  add column if not exists transcript_language   text,
  add column if not exists transcript_status     text,
  add column if not exists transcript_error      text,
  add column if not exists transcript_attempts   integer not null default 0,
  add column if not exists transcript_updated_at timestamptz,
  add column if not exists transcript_drive_path text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tc_recordings_transcript_check') then
    alter table public.tc_recordings add constraint tc_recordings_transcript_check check (
      (transcript_status is null or transcript_status in ('working', 'done', 'failed'))
      and (transcript is null or length(transcript) <= 200000)
      and (transcript_en is null or length(transcript_en) <= 200000)
      and (transcript_language is null or length(transcript_language) <= 40)
      and (transcript_error is null or length(transcript_error) <= 500)
      and transcript_attempts between 0 and 1000
      and (transcript_drive_path is null or length(transcript_drive_path) <= 300));
  end if;
end $$;

-- recordings still waiting for a transcript (what the batch job scans)
create index if not exists tc_recordings_transcript_todo_idx
  on public.tc_recordings (tenant_id, created_at) where transcript_status is null or transcript_status <> 'done';
