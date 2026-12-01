-- A plain Postgres standing in for Supabase's auth, with code-router.sql on it (tests only).
-- Agencies A and B (each signed in as itself), a phone of A, the Adal codes phone P, Adal itself (admin).
\set ON_ERROR_STOP 1
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
grant usage on schema auth, public to authenticated;
create table if not exists public.agencies (id uuid primary key, is_admin boolean default false);
create table if not exists public.keep_devices (user_id uuid, agency_id uuid, revoked boolean default false);
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from agencies where id = auth.uid() and is_admin) $$;
create or replace function public.keep_agency() returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select agency_id from keep_devices where user_id = auth.uid() and not revoked), case when exists (select 1 from keep_devices where user_id = auth.uid()) then null else auth.uid() end) $$;
insert into agencies values ('aaaaaaaa-0000-0000-0000-000000000000', false), ('bbbbbbbb-0000-0000-0000-000000000000', false), ('adad0000-0000-0000-0000-000000000000', true) on conflict do nothing;
insert into keep_devices values ('a0a0a0a0-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000'), ('99999999-0000-0000-0000-000000000000', 'adad0000-0000-0000-0000-000000000000');
\ir ../code-router.sql
insert into adal_code_phones (user_id, name) values ('99999999-0000-0000-0000-000000000000', 'Adal codes phone') on conflict do nothing;
