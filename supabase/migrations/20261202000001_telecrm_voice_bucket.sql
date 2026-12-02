-- Natural IVR voice (2026-12-02): private Storage bucket for the WAV clips TeleCRM makes with
-- Gemini text-to-speech. Only the service role (server) reads and writes it; Exotel gets the
-- audio through /api/exotel/voice/<keys>.wav. Additive only: a new bucket, nothing else changes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tc-voice', 'tc-voice', false, 5242880, array['audio/wav'])
on conflict (id) do nothing;
