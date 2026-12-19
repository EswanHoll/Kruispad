-- CT-30: allow admin edit audit actions on kruispad.admin_actions.
-- Additive only: widen the action CHECK constraint. No new EXECUTE grants.

alter table kruispad.admin_actions
  drop constraint if exists admin_actions_action_check;

alter table kruispad.admin_actions
  add constraint admin_actions_action_check
  check (
    action in (
      'user_deleted',
      'user_deactivated',
      'user_updated',
      'user_role_demoted'
    )
  );

comment on table kruispad.admin_actions is
  'CT-23/CT-30 admin user-management audit log (delete / deactivate / edit / exclusive demotion). Written by service-role API only.';
