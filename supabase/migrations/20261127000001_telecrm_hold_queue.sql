-- =====================================================================
-- SKA TeleCRM — hold queue + hold music (2026-11-27).
-- Touches only tc_routing_config. Nothing is dropped except its two check
-- constraints, which are replaced by the same rules plus the new key:
--   hold_queue = { enabled: bool, max_wait_sec: 30-600, music: "default" | "ringtone" | "custom", music_url: text }
-- No rows are written: until the setting is saved, the app uses its defaults
-- (hold queue on, 120 s, Exotel hold music).
-- Idempotent: safe to run more than once.
-- =====================================================================

alter table public.tc_routing_config drop constraint if exists tc_routing_config_key_check;
alter table public.tc_routing_config drop constraint if exists tc_routing_config_value_shape;

alter table public.tc_routing_config add constraint tc_routing_config_key_check check (key in (
  'sticky_days', 'max_reprompts', 'office_hours', 'prompts',
  'dept_miss_behavior', 'missed_call_window_days', 'parallel_ring_max',
  'hold_queue'));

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
                           and value ->> 'music' in ('default', 'ringtone', 'custom')
                           and (not value ? 'music_url' or (jsonb_typeof(value -> 'music_url') = 'string'
                                and length(value ->> 'music_url') <= 500))
    else false
  end);
