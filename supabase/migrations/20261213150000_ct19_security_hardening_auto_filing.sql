-- CT-19: security hardening, auto-filing on Paid, notify idempotency, Google domain gate.
-- Additive only. Migration history filenames already match live schema_migrations (repo rename).

-- ---------------------------------------------------------------------------
-- H3: notify idempotency column
-- ---------------------------------------------------------------------------
alter table kruispad.audit_events
  add column if not exists notified_at timestamptz;

comment on column kruispad.audit_events.notified_at is
  'Set when /api/notify successfully claims this event for email dispatch; replays skip.';

-- ---------------------------------------------------------------------------
-- M4: fixed search_path on helper functions
-- ---------------------------------------------------------------------------
alter function kruispad.set_updated_at() set search_path = kruispad, public;
-- sha256_hex only uses extensions.digest — no kruispad objects required.
alter function kruispad.sha256_hex(text) set search_path = pg_catalog, public, extensions;

-- ---------------------------------------------------------------------------
-- H2 helper: void unused action tokens for a request
-- ---------------------------------------------------------------------------
create or replace function kruispad.void_unused_action_tokens(p_id uuid)
returns void
language plpgsql
security definer
set search_path = kruispad, public
as $$
begin
  update kruispad.action_tokens
  set used_at = now()
  where request_id = p_id
    and used_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Submit / declines / cancel: void stale Action Links (H2)
-- ---------------------------------------------------------------------------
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

  perform kruispad.void_unused_action_tokens(p_id);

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

  perform kruispad.void_unused_action_tokens(p_id);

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

  perform kruispad.void_unused_action_tokens(p_id);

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

  perform kruispad.void_unused_action_tokens(p_id);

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

  perform kruispad.void_unused_action_tokens(p_id);

  update kruispad.payment_requests set status = 'cancelled', updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'cancel_request', v_from, 'cancelled', v_reason,
    jsonb_build_object('channel', p_channel));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Locked decision 1: auto-file on Paid (same transaction; second audit row)
-- ---------------------------------------------------------------------------
create or replace function kruispad.apply_finance_pay(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
declare
  r kruispad.payment_requests;
  v_role kruispad.app_role;
  v_pop int;
begin
  select * into r from kruispad.payment_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);
  if v_role <> 'finance' then raise exception 'forbidden'; end if;
  if r.status <> 'fully_approved' then raise exception 'invalid_state'; end if;

  select count(*) into v_pop
  from kruispad.request_attachments
  where request_id = p_id and attachment_kind = 'pop';
  if v_pop < 1 then
    raise exception 'validation: at least one Proof of Payment is required before Paid';
  end if;

  perform kruispad.void_unused_action_tokens(p_id);

  update kruispad.payment_requests set
    status = 'paid', finance_action_at = now(), finance_decline_reason = null, updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'finance_pay', 'fully_approved', 'paid', null,
    jsonb_build_object('channel', p_channel, 'pop_count', v_pop));

  -- Auto-file in the same transaction (Paid is transient).
  update kruispad.payment_requests set
    status = 'filed', updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'file_document', 'paid', 'filed', null,
    jsonb_build_object('channel', 'auto'));

  return r;
end;
$$;

-- Manual filing retired: keep function for legacy tokens / callers but refuse.
create or replace function kruispad.apply_file_document(p_id uuid, p_actor uuid, p_channel text)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
begin
  raise exception 'conflict: revoked';
end;
$$;

create or replace function kruispad.file_document(p_id uuid)
returns kruispad.payment_requests
language plpgsql
security definer
set search_path = kruispad, public
as $$
begin
  raise exception 'conflict: revoked';
end;
$$;

-- Legacy file_document / print_document Action Links: mark used and refuse harmlessly.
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

  if t.action::text in ('file_document', 'print_document') then
    update kruispad.action_tokens set used_at = now() where id = t.id;
    raise exception 'conflict: revoked';
  end if;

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

-- ---------------------------------------------------------------------------
-- H4: RLS active-holder guard — requestor_id path requires current_role()
-- ---------------------------------------------------------------------------
drop policy if exists payment_requests_select on kruispad.payment_requests;
create policy payment_requests_select
  on kruispad.payment_requests for select to authenticated
  using (
    kruispad.is_admin()
    or (requestor_id = auth.uid() and kruispad.current_role() is not null)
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
          or (pr.requestor_id = auth.uid() and kruispad.current_role() is not null)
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
          or (pr.requestor_id = auth.uid() and kruispad.current_role() is not null)
          or kruispad.current_role() in ('approver_1', 'approver_2', 'finance')
        )
    )
  );

-- ---------------------------------------------------------------------------
-- M5: Google OAuth domain allowlist on auth.users
-- ---------------------------------------------------------------------------
create or replace function kruispad.enforce_google_oauth_domain()
returns trigger
language plpgsql
security definer
set search_path = auth, public
as $$
declare
  v_provider text;
  v_email text;
  v_domain text;
begin
  v_provider := coalesce(new.raw_app_meta_data->>'provider', '');
  if v_provider <> 'google' then
    return new;
  end if;

  v_email := lower(coalesce(new.email, ''));
  v_domain := split_part(v_email, '@', 2);
  if v_domain not in ('kruispadhazeldean.co.za', 'gekkotech.co.za') then
    raise exception 'forbidden: google domain not allowlisted';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_google_oauth_domain on auth.users;
create trigger trg_enforce_google_oauth_domain
  before insert on auth.users
  for each row
  execute function kruispad.enforce_google_oauth_domain();

-- ---------------------------------------------------------------------------
-- H1: privilege lockdown for sensitive functions
-- ---------------------------------------------------------------------------
revoke all on function kruispad.register_attachment_for_actor(uuid, uuid, text, text, text, bigint, text, text)
  from public, anon, authenticated;
grant execute on function kruispad.register_attachment_for_actor(uuid, uuid, text, text, text, bigint, text, text)
  to service_role;

revoke all on function kruispad.record_reminder_sent(uuid, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function kruispad.record_reminder_sent(uuid, text, integer, jsonb)
  to service_role;

revoke all on function kruispad.tg_status_entered_at()
  from public, anon, authenticated;
grant execute on function kruispad.tg_status_entered_at()
  to service_role;

revoke all on function kruispad.mint_action_token(uuid, uuid, kruispad.workflow_action, integer)
  from public, anon, authenticated;
grant execute on function kruispad.mint_action_token(uuid, uuid, kruispad.workflow_action, integer)
  to service_role;

revoke all on function kruispad.peek_action_token(text)
  from public, anon, authenticated;
grant execute on function kruispad.peek_action_token(text)
  to service_role;

revoke all on function kruispad.execute_email_action(text, text)
  from public, anon, authenticated;
grant execute on function kruispad.execute_email_action(text, text)
  to service_role;

revoke all on function kruispad.void_unused_action_tokens(uuid)
  from public, anon, authenticated;
grant execute on function kruispad.void_unused_action_tokens(uuid)
  to service_role;

revoke all on function kruispad.enforce_google_oauth_domain()
  from public, anon, authenticated;
grant execute on function kruispad.enforce_google_oauth_domain()
  to service_role;

-- Filing RPC no longer callable by authenticated (auto-file on Paid).
revoke all on function kruispad.file_document(uuid) from public, anon, authenticated;
revoke all on function kruispad.apply_file_document(uuid, uuid, text) from public, anon, authenticated;

alter default privileges for role postgres in schema kruispad
  revoke execute on functions from public, anon, authenticated;

grant execute on all functions in schema kruispad to service_role;

notify pgrst, 'reload schema';
