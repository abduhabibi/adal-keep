-- ===========================================================================
-- Wrong-try counters that count (2026-12-02). Run after keep-sign-out.sql and keep-phone-staff.sql. Safe to run again:
-- it replaces only keep_login and keep_employee_login (same names, arguments and answers); no table or row changes.
--
-- Before: a wrong password counted the try in keep_join_tries, then raised an error. The raise undid the whole call,
-- the count with it, so 10 wrong tries in an hour never stopped anything.
-- Now: a wrong password counts the try and ends the call normally. It still answers as an error: PostgREST's
-- response.status (400) with {"message": "Wrong …"}. A status set this way does not undo the call, so the count stays.
-- The phones and windows already out there see exactly the error they saw before. 400, not 401, because a 401 makes
-- the phone's client sign in afresh and ask again, which would count one wrong try twice.
-- 10 wrong tries in an hour: that device is refused for the hour, even with the right password. After that the next try
-- is free, and the right password clears the count.
--
-- If keep-users.sql, keep-agency-accounts.sql or keep-sign-out.sql is run again later, run this file again after it.
-- ===========================================================================

-- A wrong try for this device, counted (the hour starts at its first wrong try).
create or replace function public.keep_count_wrong_try() returns void
language sql security definer set search_path = public as $$
  insert into keep_join_tries (user_id, n, since) values (auth.uid(), 1, now())
    on conflict (user_id) do update set n = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.n + 1 else 1 end,
      since = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.since else now() end;
$$;
revoke execute on function public.keep_count_wrong_try() from public, anon, authenticated;

create or replace function public.keep_login(p_username text, p_password text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r keep_agency_accounts; t keep_join_tries;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into t from keep_join_tries where user_id = auth.uid();
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into r from keep_agency_accounts where username = lower(trim(p_username));
  if r is null or r.disabled or r.pass_hash <> crypt(coalesce(p_password, ''), r.pass_hash) then
    perform keep_count_wrong_try();
    -- (Answered, not raised: a raise would undo the counted try.)
    perform set_config('response.status', '400', true);
    return jsonb_build_object('message', 'Wrong username or password.', 'error', 'Wrong username or password.');
  end if;
  insert into keep_devices (user_id, agency_id, name, login_user) values (auth.uid(), r.agency_id, left(coalesce(nullif(p_name, ''), 'Device'), 60), r.username)
    on conflict (user_id) do update set agency_id = excluded.agency_id, name = excluded.name, login_user = excluded.login_user, revoked = false, signed_out = false;
  delete from keep_join_tries where user_id = auth.uid();
  return jsonb_build_object('agency', r.agency_id, 'username', r.username, 'epoch', r.signout_epoch,
    'name', (select name from agencies where id = r.agency_id),
    'pcs', coalesce((select jsonb_agg(jsonb_build_object('pc', pc_id, 'name', name, 'ips', ips, 'port', port, 'seen_at', seen_at) order by seen_at desc)
                     from keep_pcs where agency_id = r.agency_id and seen_at > now() - interval '30 days'), '[]'::jsonb));
end $$;
grant execute on function public.keep_login(text, text, text) to authenticated;

create or replace function public.keep_employee_login(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a uuid := public.keep_agency(); r keep_users; t keep_join_tries;
begin
  if auth.uid() is null or a is null then raise exception 'Sign in to the agency first.'; end if;
  select * into t from keep_join_tries where user_id = auth.uid();
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into r from keep_users where agency_id = a and username = lower(trim(p_username));
  if r is null or r.disabled or r.pass_hash <> crypt(coalesce(p_password, ''), r.pass_hash) then
    perform keep_count_wrong_try();
    perform set_config('response.status', '400', true);
    return jsonb_build_object('message', 'Wrong password.', 'error', 'Wrong password.');
  end if;
  delete from keep_join_tries where user_id = auth.uid();
  return jsonb_build_object('username', r.username, 'name', r.name);
end $$;
grant execute on function public.keep_employee_login(text, text) to authenticated;
