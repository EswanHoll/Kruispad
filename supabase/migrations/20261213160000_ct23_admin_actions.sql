-- CT-23: durable admin action log for user delete / deactivate (service-role write).
-- Additive only. No new authenticated EXECUTE grants (ACL whitelist unchanged).

create table if not exists kruispad.admin_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references kruispad.profiles (id) on delete set null,
  action text not null,
  target_user_id uuid,
  target_email text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint admin_actions_action_check
    check (action in ('user_deleted', 'user_deactivated'))
);

create index if not exists admin_actions_created_idx
  on kruispad.admin_actions (created_at desc);

create index if not exists admin_actions_target_email_idx
  on kruispad.admin_actions (lower(target_email));

alter table kruispad.admin_actions enable row level security;

drop policy if exists admin_actions_select_admin on kruispad.admin_actions;
create policy admin_actions_select_admin
  on kruispad.admin_actions for select to authenticated
  using (kruispad.is_admin());

drop policy if exists admin_actions_no_direct_write on kruispad.admin_actions;
create policy admin_actions_no_direct_write
  on kruispad.admin_actions for insert to authenticated
  with check (false);

drop policy if exists admin_actions_no_direct_update on kruispad.admin_actions;
create policy admin_actions_no_direct_update
  on kruispad.admin_actions for update to authenticated
  using (false);

drop policy if exists admin_actions_no_direct_delete on kruispad.admin_actions;
create policy admin_actions_no_direct_delete
  on kruispad.admin_actions for delete to authenticated
  using (false);

grant select on table kruispad.admin_actions to authenticated;
grant select, insert, update, delete on table kruispad.admin_actions to service_role;

comment on table kruispad.admin_actions is
  'CT-23 admin user-management audit log (delete / deactivate). Written by service-role API only.';
