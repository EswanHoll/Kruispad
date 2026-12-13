-- CT-8 (updated): drop active use of `viewer`; pending self-registration = zero data access.
-- Additive / non-destructive: do NOT drop or recreate app_role enum (viewer value remains unused).
-- Apply on Kruispad-DB (schema kruispad). Idempotent where practical.

-- ---------------------------------------------------------------------------
-- Data: reassign any remaining viewer profiles / request defaults → requestor
-- ---------------------------------------------------------------------------
update kruispad.profiles
set role = 'requestor', updated_at = now()
where role::text = 'viewer';

update kruispad.invites
set role = 'requestor'
where role::text = 'viewer';

update kruispad.registration_requests
set requested_role = 'requestor'
where requested_role::text = 'viewer';

update kruispad.registration_requests
set assigned_role = 'requestor'
where assigned_role::text = 'viewer';

alter table kruispad.registration_requests
  alter column requested_role set default 'requestor';

-- Prevent new viewer assignments without dropping the enum value.
alter table kruispad.profiles drop constraint if exists profiles_role_not_viewer;
alter table kruispad.profiles
  add constraint profiles_role_not_viewer check (role::text <> 'viewer');

alter table kruispad.invites drop constraint if exists invites_role_not_viewer;
alter table kruispad.invites
  add constraint invites_role_not_viewer check (role::text <> 'viewer');

alter table kruispad.registration_requests drop constraint if exists registration_requests_requested_role_not_viewer;
alter table kruispad.registration_requests
  add constraint registration_requests_requested_role_not_viewer
  check (requested_role::text <> 'viewer');

alter table kruispad.registration_requests drop constraint if exists registration_requests_assigned_role_not_viewer;
alter table kruispad.registration_requests
  add constraint registration_requests_assigned_role_not_viewer
  check (assigned_role is null or assigned_role::text <> 'viewer');

-- ---------------------------------------------------------------------------
-- Helpers: inactive profiles and users without a profile get no role
-- ---------------------------------------------------------------------------
create or replace function kruispad.current_role()
returns kruispad.app_role
language sql
stable
security definer
set search_path = kruispad, public
as $$
  select role from kruispad.profiles
  where id = auth.uid() and is_active = true;
$$;

create or replace function kruispad.is_admin()
returns boolean
language sql
stable
security definer
set search_path = kruispad, public
as $$
  select exists (
    select 1 from kruispad.profiles
    where id = auth.uid() and role = 'admin' and is_active = true
  );
$$;

-- ---------------------------------------------------------------------------
-- Admin role assignment: demote exclusive holders to requestor (not viewer)
-- ---------------------------------------------------------------------------
create or replace function kruispad.admin_set_role(p_user_id uuid, p_role kruispad.app_role)
returns kruispad.profiles
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  p kruispad.profiles;
  prev kruispad.profiles;
  v_from kruispad.app_role;
begin
  if not kruispad.is_admin() then raise exception 'forbidden'; end if;
  if p_role::text = 'viewer' then raise exception 'invalid_role: viewer retired'; end if;

  select * into p from kruispad.profiles where id = p_user_id for update;
  if not found then raise exception 'not_found'; end if;
  v_from := p.role;

  -- Reassign exclusive roles: demote previous active holder to requestor.
  if p_role in ('approver_1', 'approver_2', 'finance') then
    for prev in
      select * from kruispad.profiles
      where role = p_role and is_active = true and id <> p_user_id
      for update
    loop
      update kruispad.profiles
      set role = 'requestor', updated_at = now()
      where id = prev.id;
      perform kruispad.write_audit(
        null, auth.uid(), 'role_change', null, null,
        format('Reassigned %s: demoted previous holder', p_role::text),
        jsonb_build_object(
          'channel', 'app',
          'user_id', prev.id,
          'from_role', p_role::text,
          'to_role', 'requestor',
          'reason', 'exclusive_role_reassignment'
        )
      );
    end loop;
  end if;

  update kruispad.profiles
  set role = p_role, is_active = true, updated_at = now()
  where id = p_user_id
  returning * into p;

  perform kruispad.write_audit(
    null, auth.uid(), 'role_change', null, null,
    format('Role %s → %s', v_from::text, p_role::text),
    jsonb_build_object(
      'channel', 'app',
      'user_id', p.id,
      'from_role', v_from::text,
      'to_role', p_role::text
    )
  );

  return p;
end;
$$;

create or replace function kruispad.admin_invite_user(
  p_email text,
  p_full_name text default '',
  p_role kruispad.app_role default 'requestor'
)
returns kruispad.invites
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  normalized text := lower(trim(coalesce(p_email, '')));
  row_out kruispad.invites;
begin
  if not kruispad.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_role::text = 'viewer' then
    raise exception 'invalid_role: viewer retired';
  end if;
  if normalized = '' or position('@' in normalized) = 0 then
    raise exception 'invalid_email';
  end if;

  -- Exclusive role: demote prior holder before invite records the role.
  if p_role in ('approver_1', 'approver_2', 'finance') then
    update kruispad.profiles
    set role = 'requestor', updated_at = now()
    where role = p_role and is_active = true;
  end if;

  insert into kruispad.invites (email, full_name, role, invited_by)
  values (
    normalized,
    coalesce(nullif(trim(p_full_name), ''), split_part(normalized, '@', 1)),
    p_role,
    auth.uid()
  )
  on conflict (email) do update
    set full_name = excluded.full_name,
        role = excluded.role,
        invited_by = excluded.invited_by,
        consumed_at = null,
        created_at = now()
  returning * into row_out;

  perform kruispad.write_audit(
    null, auth.uid(), 'role_invite', null, null,
    format('Invite %s as %s', normalized, p_role::text),
    jsonb_build_object('channel', 'app', 'email', normalized, 'role', p_role::text)
  );

  return row_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: no viewer read path; no profile → no payment/attachment/POP/audit access
-- ---------------------------------------------------------------------------
drop policy if exists payment_requests_select on kruispad.payment_requests;
create policy payment_requests_select
  on kruispad.payment_requests for select to authenticated
  using (
    kruispad.is_admin()
    or requestor_id = auth.uid()
    or (kruispad.current_role() = 'approver_1' and status = 'submitted')
    or (kruispad.current_role() = 'approver_2' and status = 'submitted')
    or (kruispad.current_role() = 'finance' and status in ('fully_approved', 'paid', 'filed'))
    or (kruispad.current_role() = 'requestor' and requestor_id = auth.uid())
  );

drop policy if exists attachments_select on kruispad.request_attachments;
create policy attachments_select
  on kruispad.request_attachments for select to authenticated
  using (
    exists (
      select 1 from kruispad.payment_requests pr
      where pr.id = request_id
        and (
          kruispad.is_admin()
          or pr.requestor_id = auth.uid()
          or (kruispad.current_role() = 'approver_1' and pr.status = 'submitted')
          or (kruispad.current_role() = 'approver_2' and pr.status = 'submitted')
          or (kruispad.current_role() = 'finance' and pr.status in ('fully_approved', 'paid', 'filed'))
        )
    )
  );

drop policy if exists audit_select on kruispad.audit_events;
create policy audit_select
  on kruispad.audit_events for select to authenticated
  using (
    (
      request_id is null
      and kruispad.is_admin()
    )
    or exists (
      select 1 from kruispad.payment_requests pr
      where pr.id = request_id
        and (
          kruispad.is_admin()
          or pr.requestor_id = auth.uid()
          or kruispad.current_role() in ('approver_1', 'approver_2', 'finance')
        )
    )
  );

drop policy if exists storage_kruispad_attachments_select on storage.objects;
create policy storage_kruispad_attachments_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'kruispad-attachments'
    and kruispad.current_role() is not null
    and (
      kruispad.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from kruispad.request_attachments ra
        join kruispad.payment_requests pr on pr.id = ra.request_id
        where ra.storage_path = name
          and (
            pr.requestor_id = auth.uid()
            or (kruispad.current_role() = 'approver_1' and pr.status = 'submitted')
            or (kruispad.current_role() = 'approver_2' and pr.status = 'submitted')
            or (kruispad.current_role() = 'finance' and pr.status in ('fully_approved', 'paid', 'filed'))
          )
      )
    )
  );

-- Pending registrants may read only their own pending row (for the landing page).
-- Still zero access to payment_requests / attachments / audit / storage (no profile → no role).
drop policy if exists registration_requests_select_admin on kruispad.registration_requests;
create policy registration_requests_select_admin
  on kruispad.registration_requests for select to authenticated
  using (kruispad.is_admin());

drop policy if exists registration_requests_select_own_pending on kruispad.registration_requests;
create policy registration_requests_select_own_pending
  on kruispad.registration_requests for select to authenticated
  using (
    status = 'pending'
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

grant execute on function kruispad.is_admin() to authenticated;
grant execute on function kruispad.current_role() to authenticated;
grant execute on function kruispad.admin_set_role(uuid, kruispad.app_role) to authenticated;
grant execute on function kruispad.admin_invite_user(text, text, kruispad.app_role) to authenticated;

notify pgrst, 'reload schema';
