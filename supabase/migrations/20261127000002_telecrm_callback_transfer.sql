-- =====================================================================
-- SKA TeleCRM — transfer a live call by call-back (2026-11-27).
-- Additive only: one nullable column and one index on a TeleCRM table.
--   callback_call_id = the outbound call TeleCRM placed from the colleague
--   to the client ("Call back from colleague"). When the client answers it,
--   the transfer is marked answered automatically (routing.engine
--   completeOutbound -> settleCallbackTransfer).
-- Idempotent: safe to run more than once.
-- =====================================================================

alter table public.tc_call_transfers add column if not exists callback_call_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tc_call_transfers_callback_call_fk') then
    alter table public.tc_call_transfers add constraint tc_call_transfers_callback_call_fk
      foreign key (tenant_id, callback_call_id) references public.tc_calls (tenant_id, id)
      on delete set null (callback_call_id);
  end if;
end $$;

create index if not exists tc_call_transfers_callback_call_idx
  on public.tc_call_transfers (callback_call_id) where callback_call_id is not null;
