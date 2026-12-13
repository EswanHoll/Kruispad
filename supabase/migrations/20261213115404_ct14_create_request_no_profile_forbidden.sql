-- CT-14 MED-2 + Review Bot MUST-FIX: profile-less / inactive callers must be
-- fail-closed. Returning NULL from _role_of made `if v_role <> …` / `not in`
-- guards evaluate to NULL and skip the raise (~20 RPCs).
-- Additive: CREATE OR REPLACE only. Orthogonal to PR #21 (viewer / SendGrid).

-- Raises 'forbidden' when the actor has no profile or is_active = false.
-- No caller relies on NULL; all role guards assume a real app_role.
create or replace function kruispad._role_of(p_actor uuid)
returns kruispad.app_role
language plpgsql
stable
security definer
set search_path = kruispad, public
as $$
declare
  v_role kruispad.app_role;
begin
  if p_actor is null then
    raise exception 'forbidden';
  end if;

  select role into v_role
  from kruispad.profiles
  where id = p_actor and is_active = true;

  if v_role is null then
    raise exception 'forbidden';
  end if;

  return v_role;
end;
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
  -- _role_of raises 'forbidden' for missing / inactive profiles (fail-closed).
  v_role := kruispad._role_of(auth.uid());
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
