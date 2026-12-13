-- CT-6 Wave 2 / CT-12: reminder tracking (3-day + 7-day, once per stage).
-- Idempotent. Do not apply to production from this agent session.

create table if not exists kruispad.request_reminders (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references kruispad.payment_requests (id) on delete cascade,
  stage text not null,
  threshold_days int not null,
  sent_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  constraint request_reminders_stage_check
    check (stage in ('submitted', 'fully_approved', 'paid')),
  constraint request_reminders_threshold_check
    check (threshold_days in (3, 7)),
  constraint request_reminders_unique_stage_threshold
    unique (request_id, stage, threshold_days)
);

create index if not exists request_reminders_request_idx
  on kruispad.request_reminders (request_id, sent_at);

alter table kruispad.request_reminders enable row level security;

drop policy if exists request_reminders_select_admin on kruispad.request_reminders;
create policy request_reminders_select_admin
  on kruispad.request_reminders for select to authenticated
  using (kruispad.is_admin());

drop policy if exists request_reminders_no_direct_write on kruispad.request_reminders;
create policy request_reminders_no_direct_write
  on kruispad.request_reminders for insert to authenticated
  with check (false);

drop policy if exists request_reminders_no_direct_update on kruispad.request_reminders;
create policy request_reminders_no_direct_update
  on kruispad.request_reminders for update to authenticated
  using (false);

drop policy if exists request_reminders_no_direct_delete on kruispad.request_reminders;
create policy request_reminders_no_direct_delete
  on kruispad.request_reminders for delete to authenticated
  using (false);

grant select on kruispad.request_reminders to authenticated;
grant all on kruispad.request_reminders to service_role;

-- Record a sent reminder (service role / cron). Idempotent via unique constraint.
create or replace function kruispad.record_reminder_sent(
  p_request_id uuid,
  p_stage text,
  p_threshold_days int,
  p_payload jsonb default '{}'::jsonb
)
returns kruispad.request_reminders
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  row kruispad.request_reminders;
begin
  if p_stage not in ('submitted', 'fully_approved', 'paid') then
    raise exception 'validation: invalid reminder stage';
  end if;
  if p_threshold_days not in (3, 7) then
    raise exception 'validation: threshold must be 3 or 7';
  end if;

  insert into kruispad.request_reminders (request_id, stage, threshold_days, payload)
  values (p_request_id, p_stage, p_threshold_days, coalesce(p_payload, '{}'::jsonb))
  on conflict (request_id, stage, threshold_days) do nothing
  returning * into row;

  if row.id is null then
    select * into row
    from kruispad.request_reminders
    where request_id = p_request_id
      and stage = p_stage
      and threshold_days = p_threshold_days;
  else
    perform kruispad.write_audit(
      p_request_id,
      null,
      case when p_threshold_days = 3 then 'reminder_3d' else 'reminder_7d' end,
      p_stage::kruispad.request_status,
      p_stage::kruispad.request_status,
      null,
      jsonb_build_object(
        'channel', 'cron',
        'threshold_days', p_threshold_days,
        'stage', p_stage
      ) || coalesce(p_payload, '{}'::jsonb)
    );
  end if;

  return row;
end;
$$;

grant execute on function kruispad.record_reminder_sent(uuid, text, int, jsonb) to service_role;
