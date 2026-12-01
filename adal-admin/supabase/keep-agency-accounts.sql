-- ===========================================================================
-- The agency's own sign-in (2026-12-01, the owner: "the password that the login page is asking for is not the
-- password we set before for employee, it is a username and password for a specific agency").
-- Run after keep-users.sql: Dashboard → SQL Editor → paste → Run. Safe to run again.
--
-- keep_agency_accounts  one username + bcrypt hash per agency (e.g. "nuzla"), set and reset in Adal Keep Admin.
--                       The agency's PCs read their own row (a copy kept on every PC, so a sign-in works offline).
-- keep_login            a new phone or PC signs in with the AGENCY's username and password (no longer an employee's):
--                       it becomes one of that agency's devices. A wrong agency's password never opens another one.
-- Employees (keep_users) stay as they are: their passwords are asked inside the dashboard; Admin can reset them.
-- ===========================================================================

create extension if not exists pgcrypto;

create table if not exists public.keep_agency_accounts (
  agency_id  uuid primary key references auth.users on delete cascade,
  username   text not null unique check (username = lower(username) and length(username) between 2 and 60),
  pass_hash  text not null,
  disabled   boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.keep_agency_accounts enable row level security;
-- Only the agency's own PC reads its row (the hash, to check a sign-in offline); nobody else.
drop policy if exists keep_agency_accounts_owner on public.keep_agency_accounts;
create policy keep_agency_accounts_owner on public.keep_agency_accounts for select using (agency_id = auth.uid());

-- A new device signs in with the agency's account. 10 wrong tries in an hour stop that device for the hour.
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
    on conflict (user_id) do update set agency_id = excluded.agency_id, name = excluded.name, login_user = excluded.login_user, revoked = false;
  delete from keep_join_tries where user_id = auth.uid();
  return jsonb_build_object('agency', r.agency_id, 'username', r.username,
    'name', (select name from agencies where id = r.agency_id),
    'pcs', coalesce((select jsonb_agg(jsonb_build_object('pc', pc_id, 'name', name, 'ips', ips, 'port', port, 'seen_at', seen_at) order by seen_at desc)
                     from keep_pcs where agency_id = r.agency_id and seen_at > now() - interval '30 days'), '[]'::jsonb));
end $$;
grant execute on function public.keep_login(text, text, text) to authenticated;

-- Adal Keep Admin (the service key only): set or reset the agency's sign-in, or turn it off / on.
-- p_password null = keep the password. Turning it off also stops the devices that signed in with it.
create or replace function public.keep_admin_set_agency_account(p_agency uuid, p_username text, p_password text, p_disabled boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare n text := lower(trim(coalesce(p_username, ''))); cur keep_agency_accounts;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Adal Keep Admin only'; end if;
  select * into cur from keep_agency_accounts where agency_id = p_agency;
  if n = '' then n := cur.username; end if;
  if n is null or length(n) < 2 or n ~ '\s' then raise exception 'Type a username (no spaces).'; end if;
  if exists (select 1 from keep_agency_accounts where username = n and agency_id <> p_agency) then raise exception 'That username is taken by another agency.'; end if;
  if p_password is not null and length(p_password) < 6 then raise exception 'Use at least 6 characters.'; end if;
  if cur is null and p_password is null then raise exception 'A new sign-in needs a password.'; end if;
  insert into keep_agency_accounts (agency_id, username, pass_hash, disabled, updated_at)
    values (p_agency, n, crypt(p_password, gen_salt('bf')), coalesce(p_disabled, false), now())
    on conflict (agency_id) do update set username = n,
      pass_hash = case when p_password is null then keep_agency_accounts.pass_hash else crypt(p_password, gen_salt('bf')) end,
      disabled = coalesce(p_disabled, keep_agency_accounts.disabled), updated_at = now();
  if p_disabled is not null then
    update keep_devices set revoked = p_disabled where agency_id = p_agency and login_user = coalesce(cur.username, n);
  end if;
end $$;
revoke execute on function public.keep_admin_set_agency_account(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.keep_admin_set_agency_account(uuid, text, text, boolean) to service_role;
