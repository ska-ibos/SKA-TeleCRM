-- 2026-12-05: the IVR menu is configured from the TeleCRM UI (IVR Menu page).
--
-- (1) Departments are no longer tied to a menu key. tc_departments.ivr_key becomes optional
--     (approved by the office on 2026-12-05: "relax the key rule"). Existing rows keep their keys;
--     the 1-9 check and the (tenant, ivr_key) uniqueness stay, and both allow NULL, so new
--     departments simply have no key. Nothing is dropped or deleted.
alter table public.tc_departments alter column ivr_key drop not null;

-- (2) The menu: which key does what. One active row per key per tenant. Rows are never deleted:
--     a removed option is is_active = false (calls keep their history).
create table if not exists public.tc_ivr_options (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  digit         smallint not null check (digit between 1 and 9),
  action        text not null check (action in ('crm', 'missed_call', 'department', 'member', 'voicemail')),
  department_id uuid,
  member_id     uuid,
  label         text not null check (char_length(btrim(label)) between 2 and 60),
  label_hi      text check (label_hi is null or char_length(btrim(label_hi)) between 2 and 60),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (tenant_id, department_id) references public.tc_departments (tenant_id, id) on delete restrict,
  foreign key (tenant_id, member_id)     references public.tc_team_members (tenant_id, id) on delete restrict,
  check (action <> 'department' or department_id is not null),
  check (action <> 'member' or member_id is not null)
);
create unique index if not exists tc_ivr_options_one_per_key on public.tc_ivr_options (tenant_id, digit) where is_active;
create index if not exists tc_ivr_options_tenant_idx on public.tc_ivr_options (tenant_id, is_active, digit);

drop trigger if exists tc_ivr_options_updated on public.tc_ivr_options;
create trigger tc_ivr_options_updated before update on public.tc_ivr_options
  for each row execute function public.tc_set_updated_at();

-- same security as every TeleCRM table: RLS on, only the server (service role) reads and writes
alter table public.tc_ivr_options enable row level security;
revoke all on table public.tc_ivr_options from public, anon, authenticated;
grant select, insert, update, delete on table public.tc_ivr_options to service_role;
