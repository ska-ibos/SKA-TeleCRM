-- 2026-11-30: (1) a phone number on reminders, (2) assigning a call to a colleague.
-- Additive only: one nullable column, one new tc_ table. Nothing is dropped, deleted or rewritten.

-- (1) The number "Call now" dials for a reminder, typed or picked when the reminder is made.
--     Empty = as before (the reminder's call, else the client's primary number). E.164 only.
alter table public.tc_reminders add column if not exists phone text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tc_reminders_phone_e164') then
    alter table public.tc_reminders add constraint tc_reminders_phone_e164
      check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$');
  end if;
end $$;

-- (2) A call handed to a colleague with a note. The assignee may then open the call and hear its
--     recording and read its transcript, and finds it under "Assigned calls".
create table if not exists public.tc_call_assignments (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  call_id      uuid not null,
  assigned_to  uuid not null,
  assigned_by  uuid,
  note         text check (note is null or char_length(note) <= 1000),
  status       text not null default 'open' check (status in ('open', 'done')),
  done_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (tenant_id, call_id)     references public.tc_calls (tenant_id, id)        on delete cascade,
  foreign key (tenant_id, assigned_to) references public.tc_team_members (tenant_id, id) on delete cascade,
  foreign key (tenant_id, assigned_by) references public.tc_team_members (tenant_id, id) on delete set null (assigned_by)
);
create index if not exists tc_call_assignments_to_idx   on public.tc_call_assignments (tenant_id, assigned_to, status, created_at desc);
create index if not exists tc_call_assignments_by_idx   on public.tc_call_assignments (tenant_id, assigned_by, created_at desc);
create index if not exists tc_call_assignments_call_idx on public.tc_call_assignments (call_id, created_at);
-- the same call can't be open twice for the same person
create unique index if not exists tc_call_assignments_one_open
  on public.tc_call_assignments (call_id, assigned_to) where status = 'open';

drop trigger if exists tc_call_assignments_updated on public.tc_call_assignments;
create trigger tc_call_assignments_updated before update on public.tc_call_assignments
  for each row execute function public.tc_set_updated_at();

-- same security as every TeleCRM table: RLS on, only the server (service role) reads and writes
alter table public.tc_call_assignments enable row level security;
revoke all on table public.tc_call_assignments from public, anon, authenticated;
grant select, insert, update, delete on table public.tc_call_assignments to service_role;
