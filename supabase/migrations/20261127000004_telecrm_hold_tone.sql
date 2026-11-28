-- =====================================================================
-- SKA TeleCRM — TeleCRM's own hold tone (2026-11-27).
-- Allows hold_queue.music = 'telecrm' (generated chime tone, now the default).
-- Replaces only the tc_routing_config value check with the same rules plus that value.
-- Idempotent: safe to run more than once.
-- =====================================================================

alter table public.tc_routing_config drop constraint if exists tc_routing_config_value_shape;

alter table public.tc_routing_config add constraint tc_routing_config_value_shape check (
  case key
    when 'sticky_days'   then case when jsonb_typeof(value) = 'number'
                                   then (value #>> '{}')::numeric between 1 and 30 else false end
    when 'max_reprompts' then case when jsonb_typeof(value) = 'number'
                                   then (value #>> '{}')::numeric between 0 and 3 else false end
    when 'office_hours'  then jsonb_typeof(value) = 'object'
                              and value ?& array['timezone', 'days', 'start', 'end']
    when 'prompts'       then jsonb_typeof(value) = 'object'
                              and value ?& array['greeting', 'reprompt', 'after_hours']
    when 'dept_miss_behavior' then value in ('"crm"'::jsonb, '"ring_department_group"'::jsonb)
    when 'missed_call_window_days' then case when jsonb_typeof(value) = 'number'
                                   then (value #>> '{}')::numeric between 0 and 365 else false end
    when 'parallel_ring_max' then case when jsonb_typeof(value) = 'number'
                                   then (value #>> '{}')::numeric between 1 and 10 else false end
    when 'hold_queue' then jsonb_typeof(value) = 'object'
                           and value ?& array['enabled', 'max_wait_sec', 'music']
                           and jsonb_typeof(value -> 'enabled') = 'boolean'
                           and case when jsonb_typeof(value -> 'max_wait_sec') = 'number'
                                    then (value ->> 'max_wait_sec')::numeric between 30 and 600 else false end
                           and value ->> 'music' in ('telecrm', 'default', 'ringtone', 'custom')
                           and (not value ? 'music_url' or (jsonb_typeof(value -> 'music_url') = 'string'
                                and length(value ->> 'music_url') <= 500))
    else false
  end);
