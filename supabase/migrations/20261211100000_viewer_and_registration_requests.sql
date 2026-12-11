-- CT-5: view-only role + self-registration requests (admin approval).
-- Apply on Kruispad-DB (schema kruispad). Idempotent where practical.

-- ---------------------------------------------------------------------------
-- Enum: viewer
-- ---------------------------------------------------------------------------
do $$
begin
  alter type kruispad.app_role add value if not exists 'viewer';
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

do $$ begin
  create type kruispad.registration_status as enum ('pending', 'approved', 'declined');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- registration_requests
-- ---------------------------------------------------------------------------
create table if not exists kruispad.registration_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text not null default '',
  note text not null default '',
  status kruispad.registration_status not null default 'pending',
  requested_role kruispad.app_role not null default 'viewer',
  assigned_role kruispad.app_role,
  reviewed_by uuid references kruispad.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint registration_requests_email_has_at check (position('@' in email) > 1)
);

create index if not exists registration_requests_status_idx
  on kruispad.registration_requests (status, created_at desc);

-- One open request per email (normalized lower(email)).
create unique index if not exists registration_requests_pending_email_uidx
  on kruispad.registration_requests (lower(email))
  where status = 'pending';

alter table kruispad.registration_requests enable row level security;

drop policy if exists registration_requests_select_admin on kruispad.registration_requests;
create policy registration_requests_select_admin
  on kruispad.registration_requests for select to authenticated
  using (kruispad.is_admin());

-- No direct client writes — public submit + admin approve/decline use service role.
drop policy if exists registration_requests_no_direct_write on kruispad.registration_requests;
create policy registration_requests_no_direct_write
  on kruispad.registration_requests for all to authenticated
  using (false)
  with check (false);

grant select on table kruispad.registration_requests to authenticated;
grant select, insert, update, delete on table kruispad.registration_requests to service_role;

-- ---------------------------------------------------------------------------
-- RLS: viewers may read requests (and related rows); zero write paths.
-- ---------------------------------------------------------------------------
drop policy if exists payment_requests_select on kruispad.payment_requests;
create policy payment_requests_select
  on kruispad.payment_requests for select to authenticated
  using (
    kruispad.is_admin()
    or kruispad.current_role() = 'viewer'
    or initiator_id = auth.uid()
    or (kruispad.current_role() = 'approver_fred' and status = 'submitted')
    or (kruispad.current_role() = 'approver_anton' and status = 'submitted')
    or (kruispad.current_role() = 'finance' and status in ('fully_approved', 'paid', 'document_printed'))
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
          or kruispad.current_role() = 'viewer'
          or pr.initiator_id = auth.uid()
          or (kruispad.current_role() = 'approver_fred' and pr.status = 'submitted')
          or (kruispad.current_role() = 'approver_anton' and pr.status = 'submitted')
          or (kruispad.current_role() = 'finance' and pr.status in ('fully_approved', 'paid', 'document_printed'))
        )
    )
  );

drop policy if exists audit_select on kruispad.audit_events;
create policy audit_select
  on kruispad.audit_events for select to authenticated
  using (
    exists (
      select 1 from kruispad.payment_requests pr
      where pr.id = request_id
        and (
          kruispad.is_admin()
          or kruispad.current_role() = 'viewer'
          or pr.initiator_id = auth.uid()
          or kruispad.current_role() in ('approver_fred', 'approver_anton', 'finance')
        )
    )
  );

drop policy if exists storage_kruispad_attachments_select on storage.objects;
create policy storage_kruispad_attachments_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'kruispad-attachments'
    and (
      kruispad.is_admin()
      or kruispad.current_role() = 'viewer'
      or (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from kruispad.request_attachments ra
        join kruispad.payment_requests pr on pr.id = ra.request_id
        where ra.storage_path = name
          and (
            pr.initiator_id = auth.uid()
            or (kruispad.current_role() = 'approver_fred' and pr.status = 'submitted')
            or (kruispad.current_role() = 'approver_anton' and pr.status = 'submitted')
            or (kruispad.current_role() = 'finance' and pr.status in ('fully_approved', 'paid', 'document_printed'))
          )
      )
    )
  );

notify pgrst, 'reload schema';
