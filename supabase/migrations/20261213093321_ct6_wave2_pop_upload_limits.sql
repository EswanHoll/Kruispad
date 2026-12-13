-- CT-6 Wave 2 / CT-11: Proof of Payment, upload limits, status_entered_at.
-- Idempotent. Do not apply to production from this agent session.

-- ---------------------------------------------------------------------------
-- Attachment kind: request (invoice) vs pop (proof of payment)
-- ---------------------------------------------------------------------------
alter table kruispad.request_attachments
  add column if not exists attachment_kind text not null default 'request';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'request_attachments_kind_check'
      and conrelid = 'kruispad.request_attachments'::regclass
  ) then
    alter table kruispad.request_attachments
      add constraint request_attachments_kind_check
      check (attachment_kind in ('request', 'pop'));
  end if;
end $$;

create index if not exists request_attachments_kind_idx
  on kruispad.request_attachments (request_id, attachment_kind);

-- ---------------------------------------------------------------------------
-- Stage clock for reminders / stuck list (CT-12 also uses this)
-- ---------------------------------------------------------------------------
alter table kruispad.payment_requests
  add column if not exists status_entered_at timestamptz;

update kruispad.payment_requests
set status_entered_at = coalesce(status_entered_at, updated_at, created_at, now())
where status_entered_at is null;

alter table kruispad.payment_requests
  alter column status_entered_at set default now();

alter table kruispad.payment_requests
  alter column status_entered_at set not null;

create or replace function kruispad.tg_status_entered_at()
returns trigger
language plpgsql
set search_path = kruispad, public
as $$
begin
  if TG_OP = 'INSERT' then
    new.status_entered_at := coalesce(new.status_entered_at, now());
    return new;
  end if;
  if new.status is distinct from old.status then
    new.status_entered_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists payment_requests_status_entered on kruispad.payment_requests;
create trigger payment_requests_status_entered
  before insert or update of status on kruispad.payment_requests
  for each row execute function kruispad.tg_status_entered_at();

-- ---------------------------------------------------------------------------
-- Storage bucket: tighten to 10 MiB (from 20 MiB); keep PDF/JPG/PNG
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kruispad-attachments',
  'kruispad-attachments',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- register_attachment: kind + size/count limits; finance may add POP
-- ---------------------------------------------------------------------------
drop function if exists kruispad.register_attachment(uuid, text, text, text, bigint);

create or replace function kruispad.register_attachment(
  p_request_id uuid,
  p_storage_path text,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint,
  p_kind text default 'request'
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
  v_kind text;
  v_count int;
begin
  v_kind := lower(coalesce(nullif(trim(p_kind), ''), 'request'));
  if v_kind not in ('request', 'pop') then
    raise exception 'validation: attachment kind must be request or pop';
  end if;
  if p_content_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'validation: only PDF, JPG, PNG allowed';
  end if;
  if p_byte_size is null or p_byte_size <= 0 then
    raise exception 'validation: file is empty';
  end if;
  if p_byte_size > 10485760 then
    raise exception 'validation: file exceeds 10 MB limit';
  end if;

  select * into r from kruispad.payment_requests where id = p_request_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(auth.uid());

  if v_kind = 'request' then
    if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;
    if r.requestor_id <> auth.uid() then raise exception 'forbidden'; end if;
    if r.status <> 'drafted' then raise exception 'invalid_state'; end if;
    select count(*) into v_count
    from kruispad.request_attachments
    where request_id = p_request_id and attachment_kind = 'request';
    if v_count >= 5 then
      raise exception 'validation: at most 5 request attachments allowed';
    end if;
  else
    -- POP: Finance only, while awaiting pay.
    if v_role <> 'finance' then raise exception 'forbidden'; end if;
    if r.status <> 'fully_approved' then raise exception 'invalid_state'; end if;
    select count(*) into v_count
    from kruispad.request_attachments
    where request_id = p_request_id and attachment_kind = 'pop';
    if v_count >= 3 then
      raise exception 'validation: at most 3 Proof of Payment files allowed';
    end if;
  end if;

  insert into kruispad.request_attachments (
    request_id, storage_path, file_name, content_type, byte_size, uploaded_by, attachment_kind
  ) values (
    p_request_id, p_storage_path, p_file_name, p_content_type, p_byte_size, auth.uid(), v_kind
  ) returning * into a;

  perform kruispad.write_audit(
    p_request_id, auth.uid(),
    case when v_kind = 'pop' then 'attach_pop' else 'attach_file' end,
    r.status, r.status, null,
    jsonb_build_object(
      'channel', 'app',
      'file_name', p_file_name,
      'content_type', p_content_type,
      'attachment_kind', v_kind,
      'byte_size', p_byte_size
    )
  );
  return a;
end;
$$;

-- Service-role / Action Link path: register POP (or request) as a known actor.
create or replace function kruispad.register_attachment_for_actor(
  p_actor uuid,
  p_request_id uuid,
  p_storage_path text,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint,
  p_kind text default 'pop',
  p_channel text default 'email_link'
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
  v_kind text;
  v_count int;
begin
  v_kind := lower(coalesce(nullif(trim(p_kind), ''), 'pop'));
  if v_kind not in ('request', 'pop') then
    raise exception 'validation: attachment kind must be request or pop';
  end if;
  if p_content_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'validation: only PDF, JPG, PNG allowed';
  end if;
  if p_byte_size is null or p_byte_size <= 0 then
    raise exception 'validation: file is empty';
  end if;
  if p_byte_size > 10485760 then
    raise exception 'validation: file exceeds 10 MB limit';
  end if;

  select * into r from kruispad.payment_requests where id = p_request_id for update;
  if not found then raise exception 'not_found'; end if;
  v_role := kruispad._role_of(p_actor);

  if v_kind = 'pop' then
    if v_role <> 'finance' then raise exception 'forbidden'; end if;
    if r.status <> 'fully_approved' then raise exception 'invalid_state'; end if;
    select count(*) into v_count
    from kruispad.request_attachments
    where request_id = p_request_id and attachment_kind = 'pop';
    if v_count >= 3 then
      raise exception 'validation: at most 3 Proof of Payment files allowed';
    end if;
  else
    if v_role not in ('requestor', 'admin') then raise exception 'forbidden'; end if;
    if r.requestor_id <> p_actor then raise exception 'forbidden'; end if;
    if r.status <> 'drafted' then raise exception 'invalid_state'; end if;
    select count(*) into v_count
    from kruispad.request_attachments
    where request_id = p_request_id and attachment_kind = 'request';
    if v_count >= 5 then
      raise exception 'validation: at most 5 request attachments allowed';
    end if;
  end if;

  insert into kruispad.request_attachments (
    request_id, storage_path, file_name, content_type, byte_size, uploaded_by, attachment_kind
  ) values (
    p_request_id, p_storage_path, p_file_name, p_content_type, p_byte_size, p_actor, v_kind
  ) returning * into a;

  perform kruispad.write_audit(
    p_request_id, p_actor,
    case when v_kind = 'pop' then 'attach_pop' else 'attach_file' end,
    r.status, r.status, null,
    jsonb_build_object(
      'channel', coalesce(nullif(trim(p_channel), ''), 'email_link'),
      'file_name', p_file_name,
      'content_type', p_content_type,
      'attachment_kind', v_kind,
      'byte_size', p_byte_size
    )
  );
  return a;
end;
$$;

-- ---------------------------------------------------------------------------
-- apply_finance_pay: require ≥1 POP (ADR-0008); Paid stays one-way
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

  update kruispad.payment_requests set
    status = 'paid', finance_action_at = now(), finance_decline_reason = null, updated_at = now()
  where id = p_id returning * into r;

  perform kruispad.write_audit(r.id, p_actor, 'finance_pay', 'fully_approved', 'paid', null,
    jsonb_build_object('channel', p_channel, 'pop_count', v_pop));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function kruispad.register_attachment(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function kruispad.register_attachment(uuid, text, text, text, bigint, text) to authenticated;
grant execute on function kruispad.register_attachment_for_actor(uuid, uuid, text, text, text, bigint, text, text) to service_role;
grant execute on all functions in schema kruispad to service_role;
