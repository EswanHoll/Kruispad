-- CT-14 MED-2: profile-less / inactive callers get a clean `forbidden` from
-- create_payment_request instead of a raw FK / null-role database error.
-- Additive: CREATE OR REPLACE only. Does not touch viewer or SendGrid.

create or replace function kruispad._role_of(p_actor uuid)
returns kruispad.app_role
language sql
stable
security definer
set search_path = kruispad, public
as $$
  select role from kruispad.profiles
  where id = p_actor and is_active = true;
$$;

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
  -- No profile or inactive profile → clean forbidden (not a raw FK error).
  if v_role is null then raise exception 'forbidden'; end if;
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

grant execute on function kruispad.create_payment_request(date, text, kruispad.payment_type, text, numeric) to authenticated;

notify pgrst, 'reload schema';
