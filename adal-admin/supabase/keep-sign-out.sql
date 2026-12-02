-- ===========================================================================
-- "Sign out every device" of an agency (2026-12-01, the owner: "sign out the nuzlas from adal keep and I will open
-- for them through their account I got from adal admin"). Run after keep-agency-accounts.sql. Safe to run again.
-- Then run keep-login-tries.sql (the wrong tries of keep_login are only counted with its version).
--
-- Not a lock and not a suspend (that stays Admin's Lock): the agency's PCs go on with their data, robots, sync and
-- backups; every window and phone is asked for the agency's sign-in again.
--   keep_agency_accounts.signout_epoch  goes up by one: every PC takes it in and stops taking older sign-ins
--   keep_devices.signed_out             the agency's phones (not its Companion PCs' own accounts) see the sign-in page
-- Refused while the agency has no sign-in (nobody locked out).
-- ===========================================================================

alter table public.keep_agency_accounts add column if not exists signout_epoch int not null default 0;
alter table public.keep_devices add column if not exists signed_out boolean not null default false;

-- A signed-out phone reads nothing of the agency until it signs in again (its own row it still sees: keep_devices_self).
create or replace function public.keep_agency() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select agency_id from keep_devices where user_id = auth.uid() and not revoked and not signed_out),
    case when exists (select 1 from keep_devices where user_id = auth.uid()) then null else auth.uid() end
  )
$$;

create or replace function public.keep_admin_sign_out_all(p_agency uuid) returns int
language plpgsql security definer set search_path = public as $$
declare e int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Adal Keep Admin only'; end if;
  if not exists (select 1 from keep_agency_accounts where agency_id = p_agency and not disabled) then
    raise exception 'Create the agency sign-in first';
  end if;
  update keep_agency_accounts set signout_epoch = signout_epoch + 1, updated_at = now() where agency_id = p_agency returning signout_epoch into e;
  update keep_devices set signed_out = true where agency_id = p_agency and coalesce(name, '') not like 'Companion ·%';
  return e;
end $$;
revoke execute on function public.keep_admin_sign_out_all(uuid) from public, anon, authenticated;
grant execute on function public.keep_admin_sign_out_all(uuid) to service_role;

-- Signing in again: the device is in again (and learns the epoch it signed in under).
create or replace function public.keep_login(p_username text, p_password text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r keep_agency_accounts; t keep_join_tries;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into t from keep_join_tries where user_id = auth.uid();
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into r from keep_agency_accounts where username = lower(trim(p_username));
  if r is null or r.disabled or r.pass_hash <> crypt(coalesce(p_password, ''), r.pass_hash) then
    insert into keep_join_tries (user_id, n, since) values (auth.uid(), 1, now())
      on conflict (user_id) do update set n = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.n + 1 else 1 end,
        since = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.since else now() end;
    raise exception 'Wrong username or password.';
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
