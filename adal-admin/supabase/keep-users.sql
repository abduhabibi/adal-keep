-- ===========================================================================
-- Sign in with a username and password (2026-12-01, the owner: "the 5 digit
-- code is removed for ever … we will be using username and password").
-- Run after keep-sync.sql: Dashboard → SQL Editor → paste → Run. Safe to run again.
--
-- keep_users  a username (one in all of Adal Keep) → its agency, a bcrypt hash.
--             The agency's PCs publish their Adal Keep users here; Adal Keep
--             Admin makes, resets and turns off users (the PC takes those in).
-- keep_pcs    the agency's PCs and their addresses on the office network, so a
--             device that signed in finds its PC without typing anything.
-- keep_login  a new device (its own new account) signs in: right username and
--             password → it is one of the agency's devices (keep_devices).
-- ===========================================================================

create extension if not exists pgcrypto;

create table if not exists public.keep_users (
  username   text primary key check (username = lower(username) and length(username) between 2 and 60),
  agency_id  uuid not null references auth.users on delete cascade,
  pass_hash  text not null,
  name       text,
  disabled   boolean not null default false,
  made_by    text not null default 'pc',          -- pc · admin (the PC takes an admin's change in, then says pc)
  updated_at timestamptz not null default now()
);
create index if not exists keep_users_agency on public.keep_users (agency_id);
alter table public.keep_users enable row level security;
-- The agency's own PC reads its users (to take Admin's changes in); nobody else reads a hash.
drop policy if exists keep_users_owner on public.keep_users;
create policy keep_users_owner on public.keep_users for select using (agency_id = auth.uid());

alter table public.keep_devices add column if not exists login_user text;

create table if not exists public.keep_pcs (
  agency_id  uuid not null references auth.users on delete cascade,
  pc_id      text not null,
  name       text,
  ips        text[] not null default '{}',
  port       int not null default 4100,
  seen_at    timestamptz not null default now(),
  primary key (agency_id, pc_id)
);
alter table public.keep_pcs enable row level security;
drop policy if exists keep_pcs_read on public.keep_pcs;
create policy keep_pcs_read on public.keep_pcs for select using (agency_id = public.keep_agency());

-- A PC of the agency (the main one, or a device of it) says where it is.
create or replace function public.keep_pc_beat(p_pc text, p_name text, p_ips text[], p_port int) returns void
language plpgsql security definer set search_path = public as $$
declare a uuid := public.keep_agency();
begin
  if a is null then raise exception 'not signed in'; end if;
  insert into keep_pcs (agency_id, pc_id, name, ips, port, seen_at)
    values (a, left(p_pc, 64), left(coalesce(p_name, ''), 60), coalesce(p_ips[1:8], '{}'), coalesce(p_port, 4100), now())
    on conflict (agency_id, pc_id) do update set name = excluded.name, ips = excluded.ips, port = excluded.port, seen_at = now();
end $$;
grant execute on function public.keep_pc_beat(text, text, text[], int) to authenticated;

-- The agency's PC publishes its users: [{username, pass_hash, name, disabled}].
-- Returns the usernames another agency has already (those cannot sign in from a new device).
create or replace function public.keep_publish_users(p_users jsonb) returns text[]
language plpgsql security definer set search_path = public as $$
declare u jsonb; n text; taken text[] := '{}';
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from keep_devices where user_id = auth.uid()) then raise exception 'only the agency itself'; end if;
  for u in select * from jsonb_array_elements(coalesce(p_users, '[]'::jsonb)) loop
    n := lower(trim(u->>'username'));
    if n is null or length(n) < 2 or coalesce(u->>'pass_hash', '') !~ '^\$2[aby]\$' then continue; end if;
    if exists (select 1 from keep_users where username = n and agency_id <> auth.uid()) then taken := taken || n; continue; end if;
    insert into keep_users (username, agency_id, pass_hash, name, disabled, made_by, updated_at)
      values (n, auth.uid(), regexp_replace(u->>'pass_hash', '^\$2[by]\$', '$2a$'), left(u->>'name', 60), coalesce((u->>'disabled')::boolean, false), 'pc', now())
      on conflict (username) do update set pass_hash = excluded.pass_hash, name = excluded.name, disabled = excluded.disabled, made_by = 'pc', updated_at = now()
      where keep_users.agency_id = auth.uid();
    update keep_devices set revoked = true where agency_id = auth.uid() and login_user = n and coalesce((u->>'disabled')::boolean, false);
  end loop;
  return taken;
end $$;
grant execute on function public.keep_publish_users(jsonb) to authenticated;

-- A new device signs in. 10 wrong tries in an hour stop that device for the hour.
create or replace function public.keep_login(p_username text, p_password text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r keep_users; t keep_join_tries;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into t from keep_join_tries where user_id = auth.uid();
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into r from keep_users where username = lower(trim(p_username));
  if r is null or r.disabled or r.pass_hash <> crypt(coalesce(p_password, ''), r.pass_hash) then
    insert into keep_join_tries (user_id, n, since) values (auth.uid(), 1, now())
      on conflict (user_id) do update set n = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.n + 1 else 1 end,
        since = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.since else now() end;
    raise exception 'Wrong username or password.';
  end if;
  insert into keep_devices (user_id, agency_id, name, login_user) values (auth.uid(), r.agency_id, left(coalesce(nullif(p_name, ''), 'Device'), 60), r.username)
    on conflict (user_id) do update set agency_id = excluded.agency_id, name = excluded.name, login_user = excluded.login_user, revoked = false;
  delete from keep_join_tries where user_id = auth.uid();
  return jsonb_build_object('agency', r.agency_id, 'username', r.username, 'name', r.name,
    'pcs', coalesce((select jsonb_agg(jsonb_build_object('pc', pc_id, 'name', name, 'ips', ips, 'port', port, 'seen_at', seen_at) order by seen_at desc)
                     from keep_pcs where agency_id = r.agency_id and seen_at > now() - interval '30 days'), '[]'::jsonb));
end $$;
grant execute on function public.keep_login(text, text, text) to authenticated;

-- Adal Keep Admin (the service key only): make a user, reset the password, turn off or on.
-- p_password null = keep the password. Turning off also stops that user's devices.
create or replace function public.keep_admin_set_user(p_agency uuid, p_username text, p_password text, p_disabled boolean, p_name text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare n text := lower(trim(p_username));
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Adal Keep Admin only'; end if;
  if exists (select 1 from keep_users where username = n and agency_id <> p_agency) then raise exception 'That username is taken by another agency.'; end if;
  if p_password is not null and length(p_password) < 6 then raise exception 'Use at least 6 characters.'; end if;
  if not exists (select 1 from keep_users where username = n) and p_password is null then raise exception 'A new user needs a password.'; end if;
  insert into keep_users (username, agency_id, pass_hash, name, disabled, made_by, updated_at)
    values (n, p_agency, crypt(p_password, gen_salt('bf')), left(p_name, 60), coalesce(p_disabled, false), 'admin', now())
    on conflict (username) do update set
      pass_hash = case when p_password is null then keep_users.pass_hash else crypt(p_password, gen_salt('bf')) end,
      name = coalesce(left(p_name, 60), keep_users.name), disabled = coalesce(p_disabled, keep_users.disabled), made_by = 'admin', updated_at = now();
  update keep_devices set revoked = coalesce(p_disabled, false) where agency_id = p_agency and login_user = n and p_disabled is not null;
end $$;
revoke execute on function public.keep_admin_set_user(uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.keep_admin_set_user(uuid, text, text, boolean, text) to service_role;
