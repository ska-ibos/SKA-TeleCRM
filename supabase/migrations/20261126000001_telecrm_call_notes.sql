-- Call notes for callers who are not (yet) a client.
-- Clients live in SKA OS and can't be created from TeleCRM, so an unknown caller's call
-- could not get a note. A note may now belong to a call only; when the caller is later
-- linked to a client (linkCallToClient), the app moves those notes onto the client.
-- Non-destructive: no rows changed or removed, only a NOT NULL relaxed on TeleCRM's own
-- table, plus a check that every note still points at a client or a call.
alter table public.tc_notes alter column client_id drop not null;

alter table public.tc_notes
  add constraint tc_notes_client_or_call check (client_id is not null or call_id is not null);
