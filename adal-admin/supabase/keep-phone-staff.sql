-- ===========================================================================
-- The employee sign-in on the phone while the agency's PCs are off (2026-12-02). Run after keep-sign-out.sql.
-- Safe to run again. With a PC on, the phone asks the PC itself (POST /phone-staff/login): this is only the fallback.
--
-- keep_employee_login  a phone of the agency (signed in with the agency's account) checks one employee's own password
--                      against keep_users (the hashes the agency's PCs publish). It returns her name, never a hash.
--                      10 wrong tries in an hour stop that phone for the hour.
-- Then run keep-login-tries.sql (the wrong tries are only counted with its version of this function).
-- ===========================================================================
create or replace function public.keep_employee_login(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a uuid := public.keep_agency(); r keep_users; t keep_join_tries;
begin
  if auth.uid() is null or a is null then raise exception 'Sign in to the agency first.'; end if;
  select * into t from keep_join_tries where user_id = auth.uid();
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into r from keep_users where agency_id = a and username = lower(trim(p_username));
  if r is null or r.disabled or r.pass_hash <> crypt(coalesce(p_password, ''), r.pass_hash) then
    insert into keep_join_tries (user_id, n, since) values (auth.uid(), 1, now())
      on conflict (user_id) do update set n = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.n + 1 else 1 end,
        since = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.since else now() end;
    raise exception 'Wrong password.';
  end if;
  delete from keep_join_tries where user_id = auth.uid();
  return jsonb_build_object('username', r.username, 'name', r.name);
end $$;
grant execute on function public.keep_employee_login(text, text) to authenticated;
