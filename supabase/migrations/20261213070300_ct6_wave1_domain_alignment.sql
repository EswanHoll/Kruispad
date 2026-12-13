-- CT-6 Wave 1 (CT-8, CT-9, CT-10): domain-model alignment.
-- Prerequisites (committed separately for 55P04):
--   20261213070000_ct6_wave1_role_enum_values.sql
--   20261213070100_ct6_wave1_status_enum_values.sql
--   20261213070200_ct6_wave1_action_enum_values.sql
-- Do NOT apply to production from this PR without operator approval.

-- ---------------------------------------------------------------------------
-- Profiles: is_active + role renames
-- ---------------------------------------------------------------------------
alter table kruispad.profiles
  add column if not exists is_active boolean not null default true;

update kruispad.profiles set role = 'requestor' where role::text = 'initiator';
update kruispad.profiles set role = 'approver_1' where role::text = 'approver_fred';
update kruispad.profiles set role = 'approver_2' where role::text = 'approver_anton';

alter table kruispad.profiles alter column role set default 'requestor';

-- One active holder per exclusive role (CT-9).
drop index if exists kruispad.profiles_one_active_approver_1;
create unique index profiles_one_active_approver_1
  on kruispad.profiles (role)
  where role = 'approver_1' and is_active = true;

drop index if exists kruispad.profiles_one_active_approver_2;
create unique index profiles_one_active_approver_2
  on kruispad.profiles (role)
  where role = 'approver_2' and is_active = true;

drop index if exists kruispad.profiles_one_active_finance;
create unique index profiles_one_active_finance
  on kruispad.profiles (role)
  where role = 'finance' and is_active = true;

-- ---------------------------------------------------------------------------
-- Invites default role
-- ---------------------------------------------------------------------------
update kruispad.invites set role = 'requestor' where role::text = 'initiator';
update kruispad.invites set role = 'approver_1' where role::text = 'approver_fred';
update kruispad.invites set role = 'approver_2' where role::text = 'approver_anton';
alter table kruispad.invites alter column role set default 'requestor';

-- ---------------------------------------------------------------------------
-- Payment requests: rename owner + lane columns; status rename
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'kruispad' and table_name = 'payment_requests' and column_name = 'initiator_id'
  ) then
    alter table kruispad.payment_requests rename column initiator_id to requestor_id;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'kruispad' and table_name = 'payment_requests' and column_name = 'fred_status'
  ) then
    alter table kruispad.payment_requests rename column fred_status to approver_1_status;
    alter table kruispad.payment_requests rename column fred_action_at to approver_1_action_at;
    alter table kruispad.payment_requests rename column fred_decline_reason to approver_1_decline_reason;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'kruispad' and table_name = 'payment_requests' and column_name = 'anton_status'
  ) then
    alter table kruispad.payment_requests rename column anton_status to approver_2_status;
    alter table kruispad.payment_requests rename column anton_action_at to approver_2_action_at;
    alter table kruispad.payment_requests rename column anton_decline_reason to approver_2_decline_reason;
  end if;
end $$;

drop index if exists kruispad.payment_requests_initiator_idx;
create index if not exists payment_requests_requestor_idx
  on kruispad.payment_requests (requestor_id);

-- document_printed → filed (enum value document_printed remains unused).
update kruispad.payment_requests
set status = 'filed'
where status::text = 'document_printed';

update kruispad.audit_events
set from_status = 'filed'
where from_status::text = 'document_printed';

update kruispad.audit_events
set to_status = 'filed'
where to_status::text = 'document_printed';

-- Role / system audits may have no request.
alter table kruispad.audit_events
  alter column request_id drop not null;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function kruispad.write_audit(
  p_request_id uuid,
  p_actor_id uuid,
  p_action text,
  p_from kruispad.request_status,
  p_to kruispad.request_status,
  p_reason text default null,
  p_payload jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = kruispad, public
as $$
begin
  insert into kruispad.audit_events (request_id, actor_id, action, from_status, to_status, reason, payload)
  values (p_request_id, p_actor_id, p_action, p_from, p_to, p_reason, coalesce(p_payload, '{}'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Create / save / submit (requestor + admin-as-requestor; exclusive roles blocked)
-- ---------------------------------------------------------------------------
create or replace function kruispad.create_payment_request(
  p_date_requested date,
  p_beneficiary_name text,
  p_payment_type kruispad.payment_type,
  p_description text,
  p_amount numeric
)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  v_role := kruispad._role_of(auth.uid());
  -- CT-9: only requestor or admin may create; exclusive roles cannot act as requestor.
  if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;

  insert into kruispad.payment_requests (
    requestor_id, date_requested, beneficiary_name, payment_type, description, amount, status
  ) values (
    auth.uid(), p_date_requested, coalesce(p_beneficiary_name, ''), p_payment_type,
    coalesce(p_description, ''), coalesce(p_amount, 0), 'drafted'
  ) returning * into r;

  perform kruispad.write_audit(r.id, auth.uid(), 'create_draft', null, 'drafted', null,
    jsonb_build_object('channel', 'app', 'amount', r.amount));
  return r;
end;
$$;

create or replace function kruispad.save_payment_request(
  p_id uuid,
  p_date_requested date,
  p_beneficiary_name text,
  p_payment_type kruispad.payment_type,
  p_description text,
  p_amount numeric
)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(auth.uid());
  if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;
  -- Own drafts only (admin acts as requestor on own requests).
  if r.requestor_id <> auth.uid() then raise exception 'forbidden'; end if;
  if r.status <> 'drafted' then raise exception 'invalid_state: only drafted requests are editable'; end if;

  update kruispad.payment_requests set
    date_requested = p_date_requested,
    beneficiary_name = coalesce(p_beneficiary_name, ''),
    payment_type = p_payment_type,
    description = coalesce(p_description, ''),
    amount = coalesce(p_amount, 0),
    updated_at = now()
  where id = p_id
  returning * into r;

  perform kruispad.write_audit(r.id, auth.uid(), 'save_draft', 'drafted', 'drafted', null,
    jsonb_build_object('channel', 'app'));
  return r;
end;
$$;

create or replace function kruispad.submit_payment_request(p_id uuid)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
  v_attachments int;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(auth.uid());
  if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;
  if r.requestor_id <> auth.uid() then raise exception 'forbidden'; end if;
  if r.status <> 'drafted' then raise exception 'invalid_state: must be drafted'; end if;
  if length(trim(r.beneficiary_name)) = 0 then raise exception 'validation: beneficiary_name required'; end if;
  if length(trim(r.description)) = 0 then raise exception 'validation: description required'; end if;
  if r.amount <= 0 then raise exception 'validation: amount must be positive'; end if;
  select count(*) into v_attachments from kruispad.request_attachments where request_id = p_id;
  if v_attachments < 1 then raise exception 'validation: at least one attachment required'; end if;

  -- Resubmit after decline resets both lanes; earlier approvals stay in audit.
  update kruispad.payment_requests set
    status = 'submitted',
    approver_1_status = 'pending',
    approver_2_status = 'pending',
    approver_1_action_at = null,
    approver_2_action_at = null,
    approver_1_decline_reason = null,
    approver_2_decline_reason = null,
    finance_action_at = null,
    finance_decline_reason = null,
    updated_at = now()
  where id = p_id
  returning * into r;

  perform kruispad.write_audit(r.id, auth.uid(), 'submit', 'drafted', 'submitted', null,
    jsonb_build_object('channel', 'app'));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Approvals (Admin removed from approve/decline/pay — CT-9)
-- ---------------------------------------------------------------------------
create or replace function kruispad.apply_approver_1_approve(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
  v_from kruispad.request_status;
  v_to kruispad.request_status;
  v_action text;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'approver_1' then raise exception 'forbidden'; end if;
  if r.status <> 'submitted' then raise exception 'invalid_state'; end if;
  if r.approver_1_status <> 'pending' then raise exception 'conflict: approver_1 already acted'; end if;

  v_from := r.status;
  if r.approver_2_status = 'approved' then
    v_to := 'fully_approved'; v_action := 'approver_1_approve_fully';
  else
    v_to := 'submitted'; v_action := 'approver_1_approve';
  end if;

  update kruispad.payment_requests set
    approver_1_status = 'approved', approver_1_action_at = now(), approver_1_decline_reason = null,
    status = v_to, updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, v_action, v_from, v_to, null,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_approver_1_decline(p_id uuid, p_actor uuid, p_reason text, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'validation: decline reason required';
  end if;
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'approver_1' then raise exception 'forbidden'; end if;
  if r.status <> 'submitted' then raise exception 'invalid_state'; end if;

  update kruispad.payment_requests set
    status = 'drafted',
    approver_1_status = 'pending', approver_1_action_at = null, approver_1_decline_reason = null,
    approver_2_status = 'pending', approver_2_action_at = null, approver_2_decline_reason = null,
    finance_action_at = null, finance_decline_reason = null,
    updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'approver_1_decline', 'submitted', 'drafted', trim(p_reason),
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_approver_2_approve(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
  v_from kruispad.request_status;
  v_to kruispad.request_status;
  v_action text;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'approver_2' then raise exception 'forbidden'; end if;
  if r.status <> 'submitted' then raise exception 'invalid_state'; end if;
  if r.approver_2_status <> 'pending' then raise exception 'conflict: approver_2 already acted'; end if;

  v_from := r.status;
  if r.approver_1_status = 'approved' then
    v_to := 'fully_approved'; v_action := 'approver_2_approve_fully';
  else
    v_to := 'submitted'; v_action := 'approver_2_approve';
  end if;

  update kruispad.payment_requests set
    approver_2_status = 'approved', approver_2_action_at = now(), approver_2_decline_reason = null,
    status = v_to, updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, v_action, v_from, v_to, null,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_approver_2_decline(p_id uuid, p_actor uuid, p_reason text, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'validation: decline reason required';
  end if;
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'approver_2' then raise exception 'forbidden'; end if;
  if r.status <> 'submitted' then raise exception 'invalid_state'; end if;

  update kruispad.payment_requests set
    status = 'drafted',
    approver_1_status = 'pending', approver_1_action_at = null, approver_1_decline_reason = null,
    approver_2_status = 'pending', approver_2_action_at = null, approver_2_decline_reason = null,
    finance_action_at = null, finance_decline_reason = null,
    updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'approver_2_decline', 'submitted', 'drafted', trim(p_reason),
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_finance_pay(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'finance' then raise exception 'forbidden'; end if;
  if r.status <> 'fully_approved' then raise exception 'invalid_state'; end if;

  update kruispad.payment_requests set
    status = 'paid', finance_action_at = now(), finance_decline_reason = null, updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'finance_pay', 'fully_approved', 'paid', null,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_finance_decline(p_id uuid, p_actor uuid, p_reason text, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'validation: decline reason required';
  end if;
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'finance' then raise exception 'forbidden'; end if;
  if r.status <> 'fully_approved' then raise exception 'invalid_state'; end if;
  -- Paid is one-way; this path never touches paid.

  update kruispad.payment_requests set
    status = 'drafted',
    approver_1_status = 'pending', approver_1_action_at = null, approver_1_decline_reason = null,
    approver_2_status = 'pending', approver_2_action_at = null, approver_2_decline_reason = null,
    finance_action_at = null, finance_decline_reason = null,
    updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'finance_decline', 'fully_approved', 'drafted', trim(p_reason),
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_file_document(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'admin' then raise exception 'forbidden'; end if;
  if r.status <> 'paid' then raise exception 'invalid_state'; end if;

  update kruispad.payment_requests set status = 'filed', updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'file_document', 'paid', 'filed', null,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_cancel_request(
  p_id uuid,
  p_actor uuid,
  p_reason text,
  p_channel text
)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
  v_from kruispad.request_status;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  v_from := r.status;

  if r.status in ('paid', 'filed', 'cancelled') then
    raise exception 'invalid_state: cannot cancel from %', r.status;
  end if;

  if v_role = 'requestor' then
    if r.requestor_id <> p_actor then raise exception 'forbidden'; end if;
    if r.status not in ('drafted', 'submitted') then
      raise exception 'invalid_state: requestor may cancel only drafted or submitted';
    end if;
  elsif v_role = 'admin' then
    if r.status not in ('drafted', 'submitted', 'fully_approved') then
      raise exception 'invalid_state: admin may cancel only pre-Paid';
    end if;
  else
    raise exception 'forbidden';
  end if;

  update kruispad.payment_requests set status = 'cancelled', updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'cancel_request', v_from, 'cancelled', v_reason,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

create or replace function kruispad.apply_admin_note(
  p_id uuid,
  p_actor uuid,
  p_note text,
  p_channel text
)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
begin
  if p_note is null or length(trim(p_note)) = 0 then
    raise exception 'validation: note required';
  end if;
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'admin' then raise exception 'forbidden'; end if;

  update kruispad.payment_requests set updated_at = now() where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'admin_note', r.status, r.status, trim(p_note),
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

-- Session wrappers
create or replace function kruispad.approver_1_approve(p_id uuid)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_approver_1_approve(p_id, auth.uid(), 'app'); end; $$;

create or replace function kruispad.approver_1_decline(p_id uuid, p_reason text)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_approver_1_decline(p_id, auth.uid(), p_reason, 'app'); end; $$;

create or replace function kruispad.approver_2_approve(p_id uuid)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_approver_2_approve(p_id, auth.uid(), 'app'); end; $$;

create or replace function kruispad.approver_2_decline(p_id uuid, p_reason text)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_approver_2_decline(p_id, auth.uid(), p_reason, 'app'); end; $$;

create or replace function kruispad.finance_pay(p_id uuid)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_finance_pay(p_id, auth.uid(), 'app'); end; $$;

create or replace function kruispad.finance_decline(p_id uuid, p_reason text)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_finance_decline(p_id, auth.uid(), p_reason, 'app'); end; $$;

create or replace function kruispad.file_document(p_id uuid)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_file_document(p_id, auth.uid(), 'app'); end; $$;

create or replace function kruispad.cancel_request(p_id uuid, p_reason text default null)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_cancel_request(p_id, auth.uid(), p_reason, 'app'); end; $$;

create or replace function kruispad.admin_add_note(p_id uuid, p_note text)
returns kruispad.payment_requests language plpgsql security definer set search_path = kruispad, public as $$
begin return kruispad.apply_admin_note(p_id, auth.uid(), p_note, 'app'); end; $$;

-- ---------------------------------------------------------------------------
-- Email action execute (new action names; legacy names still accepted if old tokens exist)
-- ---------------------------------------------------------------------------
create or replace function kruispad.execute_email_action(p_token text, p_reason text default null)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  t kruispad.action_tokens;
  r kruispad.payment_requests;
begin
  select * into t from kruispad.action_tokens
  where token_hash = kruispad.sha256_hex(p_token)
  for update;
  if not found then raise exception 'not_found'; end if;
  if t.used_at is not null then raise exception 'conflict: token already used'; end if;
  if t.expires_at <= now() then raise exception 'conflict: token expired'; end if;

  case
    when t.action::text in ('approver_1_approve', 'fred_approve') then
      r := kruispad.apply_approver_1_approve(t.request_id, t.recipient_id, 'email_link');
    when t.action::text in ('approver_1_decline', 'fred_decline') then
      r := kruispad.apply_approver_1_decline(t.request_id, t.recipient_id, p_reason, 'email_link');
    when t.action::text in ('approver_2_approve', 'anton_approve') then
      r := kruispad.apply_approver_2_approve(t.request_id, t.recipient_id, 'email_link');
    when t.action::text in ('approver_2_decline', 'anton_decline') then
      r := kruispad.apply_approver_2_decline(t.request_id, t.recipient_id, p_reason, 'email_link');
    when t.action::text = 'finance_pay' then
      r := kruispad.apply_finance_pay(t.request_id, t.recipient_id, 'email_link');
    when t.action::text = 'finance_decline' then
      r := kruispad.apply_finance_decline(t.request_id, t.recipient_id, p_reason, 'email_link');
    when t.action::text in ('file_document', 'print_document') then
      r := kruispad.apply_file_document(t.request_id, t.recipient_id, 'email_link');
    else raise exception 'validation: unknown action';
  end case;

  update kruispad.action_tokens set used_at = now() where id = t.id;

  update kruispad.action_tokens
  set used_at = coalesce(used_at, now())
  where request_id = t.request_id
    and recipient_id = t.recipient_id
    and used_at is null
    and id <> t.id;

  return r;
end;
$$;

create or replace function kruispad.register_attachment(
  p_request_id uuid,
  p_storage_path text,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint
)
returns kruispad.request_attachments
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  a kruispad.request_attachments;
  v_role kruispad.app_role;
begin
  if p_content_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'validation: only PDF, JPG, PNG allowed';
  end if;
  select * into r from kruispad.payment_requests where id = p_request_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(auth.uid());
  if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;
  if r.requestor_id <> auth.uid() then raise exception 'forbidden'; end if;
  if r.status <> 'drafted' then raise exception 'invalid_state'; end if;

  insert into kruispad.request_attachments (
    request_id, storage_path, file_name, content_type, byte_size, uploaded_by
  ) values (
    p_request_id, p_storage_path, p_file_name, p_content_type, p_byte_size, auth.uid()
  ) returning * into a;

  perform kruispad.write_audit(p_request_id, auth.uid(), 'attach_file', 'drafted', 'drafted', null,
    jsonb_build_object('channel', 'app', 'file_name', p_file_name, 'content_type', p_content_type));
  return a;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin role assignment: one holder + audit trail (CT-9)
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

  select * into p from kruispad.profiles where id = p_user_id for update;
  if not found then raise exception 'not_found'; end if;
  v_from := p.role;

  -- Reassign exclusive roles: demote previous active holder to viewer.
  if p_role in ('approver_1', 'approver_2', 'finance') then
    for prev in
      select * from kruispad.profiles
      where role = p_role and is_active = true and id <> p_user_id
      for update
    loop
      update kruispad.profiles
      set role = 'viewer', updated_at = now()
      where id = prev.id;
      perform kruispad.write_audit(
        null, auth.uid(), 'role_change', null, null,
        format('Reassigned %s: demoted previous holder', p_role::text),
        jsonb_build_object(
          'channel', 'app',
          'user_id', prev.id,
          'from_role', p_role::text,
          'to_role', 'viewer',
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
  if normalized = '' or position('@' in normalized) = 0 then
    raise exception 'invalid_email';
  end if;

  -- Exclusive role: demote prior holder before invite records the role.
  if p_role in ('approver_1', 'approver_2', 'finance') then
    update kruispad.profiles
    set role = 'viewer', updated_at = now()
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
-- Drop legacy person-named RPCs (replaced above)
-- ---------------------------------------------------------------------------
drop function if exists kruispad.fred_approve(uuid);
drop function if exists kruispad.fred_decline(uuid, text);
drop function if exists kruispad.anton_approve(uuid);
drop function if exists kruispad.anton_decline(uuid, text);
drop function if exists kruispad.print_document(uuid);
drop function if exists kruispad.apply_fred_approve(uuid, uuid, text);
drop function if exists kruispad.apply_fred_decline(uuid, uuid, text, text);
drop function if exists kruispad.apply_anton_approve(uuid, uuid, text);
drop function if exists kruispad.apply_anton_decline(uuid, uuid, text, text);
drop function if exists kruispad.apply_print_document(uuid, uuid, text);

-- ---------------------------------------------------------------------------
-- RLS (CT-8 viewer: requests summary rows OK; no attachments / audit / storage)
-- ---------------------------------------------------------------------------
drop policy if exists payment_requests_select on kruispad.payment_requests;
create policy payment_requests_select
  on kruispad.payment_requests for select to authenticated
  using (
    kruispad.is_admin()
    or kruispad.current_role() = 'viewer'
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
    -- Role-change / invite audits (no request): admin only.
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

-- ---------------------------------------------------------------------------
-- Privileges (re-lock after new functions)
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema kruispad from public, anon, authenticated;
alter default privileges in schema kruispad revoke execute on functions from public;

grant execute on function kruispad.is_admin() to authenticated;
grant execute on function kruispad.current_role() to authenticated;

grant execute on function kruispad.create_payment_request(date, text, kruispad.payment_type, text, numeric) to authenticated;
grant execute on function kruispad.save_payment_request(uuid, date, text, kruispad.payment_type, text, numeric) to authenticated;
grant execute on function kruispad.submit_payment_request(uuid) to authenticated;
grant execute on function kruispad.register_attachment(uuid, text, text, text, bigint) to authenticated;
grant execute on function kruispad.admin_set_role(uuid, kruispad.app_role) to authenticated;
grant execute on function kruispad.admin_invite_user(text, text, kruispad.app_role) to authenticated;
grant execute on function kruispad.approver_1_approve(uuid) to authenticated;
grant execute on function kruispad.approver_1_decline(uuid, text) to authenticated;
grant execute on function kruispad.approver_2_approve(uuid) to authenticated;
grant execute on function kruispad.approver_2_decline(uuid, text) to authenticated;
grant execute on function kruispad.finance_pay(uuid) to authenticated;
grant execute on function kruispad.finance_decline(uuid, text) to authenticated;
grant execute on function kruispad.file_document(uuid) to authenticated;
grant execute on function kruispad.cancel_request(uuid, text) to authenticated;
grant execute on function kruispad.admin_add_note(uuid, text) to authenticated;

grant execute on all functions in schema kruispad to service_role;
grant all on all tables in schema kruispad to service_role;

grant execute on function kruispad.peek_action_token(text) to anon, authenticated, service_role;
grant execute on function kruispad.execute_email_action(text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
