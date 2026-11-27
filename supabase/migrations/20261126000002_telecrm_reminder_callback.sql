-- =====================================================================
-- SKA TeleCRM: one-click call back from a reminder (2026-11-26).
-- Additive only: one nullable column and one index on a TeleCRM table.
--   callback_call_id = the outbound call placed with "Call now" on the
--   reminder. When the client answers that call, the reminder is marked
--   done automatically (reminder.service completeCallbackReminders).
-- Idempotent: safe to run more than once.
-- =====================================================================

alter table public.tc_reminders add column if not exists callback_call_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tc_reminders_callback_call_fk') then
    alter table public.tc_reminders add constraint tc_reminders_callback_call_fk
      foreign key (tenant_id, callback_call_id) references public.tc_calls (tenant_id, id)
      on delete set null (callback_call_id);
  end if;
end $$;

create index if not exists tc_reminders_callback_call_idx
  on public.tc_reminders (callback_call_id) where callback_call_id is not null;
