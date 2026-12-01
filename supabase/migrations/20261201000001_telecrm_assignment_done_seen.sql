-- SKA TeleCRM — tell the person who assigned a call when it is done (2026-12-01).
-- Additive only: one nullable column on tc_call_assignments.
--   done_seen_at  when the assigner saw the "completed" notice; null = not seen yet
--                 (reset to null when the assignment is reopened and done again)
alter table public.tc_call_assignments
  add column if not exists done_seen_at timestamptz;

-- completed assignments the assigner has not seen yet (what the notice polls)
create index if not exists tc_call_assignments_done_unseen_idx
  on public.tc_call_assignments (tenant_id, assigned_by)
  where status = 'done' and done_seen_at is null;
