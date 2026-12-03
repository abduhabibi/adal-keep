-- ===========================================================================
-- The agent page (2026-12-03): a foreign agent opens a private, expiring link and sees the CVs the agency shared with them,
-- photos at full quality, and answers Choose / Not now online. The agency's PC sees the answers at once.
-- Run after keep-branch-share.sql (it uses keep_branch_me()). Safe to run again. Needs: create extension pgcrypto (below), and a PRIVATE
-- storage bucket "agent-share" (the PC uploads the photos and CV there and hands the agent signed links that end with the link).
--
-- Nobody reads these tables directly. The agent never signs in: the link's secret (made by the PC, long and random) is the key; only its
-- SHA-256 is stored here. keep_agent_view / keep_agent_choose are the only things the anon role may call, and they answer nothing for an
-- unknown, revoked or ended link.
-- ===========================================================================
create extension if not exists pgcrypto;

create table if not exists public.keep_agent_links (
  token_hash text primary key,
  agency_id  uuid not null references auth.users on delete cascade,
  title      text,
  agent_name text,
  made_at    timestamptz not null default now(),
  until      timestamptz not null,
  revoked    boolean not null default false
);
create table if not exists public.keep_agent_items (
  id         uuid primary key default gen_random_uuid(),
  token_hash text not null references public.keep_agent_links on delete cascade,
  ref        text not null,              -- the agency's own id of the girl (never shown to the agent)
  name       text,
  info       jsonb not null default '{}',-- age, experience, languages … (only what the agency chose to show)
  photos     jsonb not null default '[]',-- [{ kind, url }] signed links, full size
  cv_url     text,
  made_at    timestamptz not null default now()
);
create index if not exists keep_agent_items_link on public.keep_agent_items (token_hash);
create table if not exists public.keep_agent_choices (
  id         bigint generated always as identity primary key,
  item_id    uuid not null references public.keep_agent_items on delete cascade,
  token_hash text not null,
  choice     text not null check (choice in ('choose','not_now')),
  at         timestamptz not null default now()
);
create index if not exists keep_agent_choices_link on public.keep_agent_choices (token_hash, id);
alter table public.keep_agent_links enable row level security;
alter table public.keep_agent_items enable row level security;
alter table public.keep_agent_choices enable row level security;

-- ---- the agency's PC (never one of its phones) ----
create or replace function public.keep_agent_link_make(p_hash text, p_title text, p_agent text, p_hours int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me(); u timestamptz := now() + make_interval(hours => least(greatest(coalesce(p_hours, 72), 1), 24 * 14));
begin
  if p_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad link'; end if;
  if (select count(*) from keep_agent_links where agency_id = me and not revoked and until > now()) >= 50 then raise exception 'too many open links'; end if;
  insert into keep_agent_links (token_hash, agency_id, title, agent_name, until) values (p_hash, me, left(p_title, 120), left(p_agent, 120), u)
    on conflict (token_hash) do update set title = excluded.title, agent_name = excluded.agent_name, until = excluded.until, revoked = false where keep_agent_links.agency_id = me;
  return u;
end $$;

create or replace function public.keep_agent_items_put(p_hash text, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me(); n int := 0; i jsonb;
begin
  if not exists (select 1 from keep_agent_links where token_hash = p_hash and agency_id = me) then raise exception 'not your link'; end if;
  delete from keep_agent_items where token_hash = p_hash and not exists (select 1 from jsonb_array_elements(p_items) e where e->>'ref' = keep_agent_items.ref);
  for i in select * from jsonb_array_elements(p_items) loop
    update keep_agent_items set name = i->>'name', info = coalesce(i->'info', '{}'), photos = coalesce(i->'photos', '[]'), cv_url = i->>'cv_url' where token_hash = p_hash and ref = i->>'ref';
    if not found then insert into keep_agent_items (token_hash, ref, name, info, photos, cv_url) values (p_hash, i->>'ref', i->>'name', coalesce(i->'info', '{}'), coalesce(i->'photos', '[]'), i->>'cv_url'); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.keep_agent_revoke(p_hash text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me();
begin update keep_agent_links set revoked = true where token_hash = p_hash and agency_id = me; end $$;

-- The answers after `p_after` (a choice id), newest last: who answered what, for which girl (the agency's own ref).
create or replace function public.keep_agent_choices_since(p_after bigint) returns table (id bigint, token_hash text, agent_name text, title text, ref text, name text, choice text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := keep_branch_me();
begin
  return query select c.id, c.token_hash, l.agent_name, l.title, i.ref, i.name, c.choice, c.at
    from keep_agent_choices c join keep_agent_items i on i.id = c.item_id join keep_agent_links l on l.token_hash = c.token_hash
    where l.agency_id = me and c.id > coalesce(p_after, 0) order by c.id limit 200;
end $$;

-- ---- the agent (anon): the secret in the link is the only key ----
create or replace function public.keep_agent_hash(p_token text) returns text
language sql immutable as $$ select encode(digest(p_token, 'sha256'), 'hex') $$;

create or replace function public.keep_agent_view(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h text := keep_agent_hash(p_token); l keep_agent_links;
begin
  select * into l from keep_agent_links where token_hash = h and not revoked and until > now();
  if not found then return null; end if;
  return jsonb_build_object('title', l.title, 'agent', l.agent_name, 'until', l.until,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'info', i.info, 'photos', i.photos, 'cv_url', i.cv_url,
       'choice', (select c.choice from keep_agent_choices c where c.item_id = i.id order by c.id desc limit 1)) order by i.made_at) from keep_agent_items i where i.token_hash = h), '[]'));
end $$;

create or replace function public.keep_agent_choose(p_token text, p_item uuid, p_choice text) returns boolean
language plpgsql security definer set search_path = public as $$
declare h text := keep_agent_hash(p_token);
begin
  if p_choice not in ('choose', 'not_now') then raise exception 'bad choice'; end if;
  if not exists (select 1 from keep_agent_links where token_hash = h and not revoked and until > now()) then return false; end if;
  if not exists (select 1 from keep_agent_items where id = p_item and token_hash = h) then return false; end if;
  if (select count(*) from keep_agent_choices where token_hash = h and at > now() - interval '1 minute') > 60 then raise exception 'slow down'; end if;
  insert into keep_agent_choices (item_id, token_hash, choice) values (p_item, h, p_choice);
  return true;
end $$;

revoke all on function public.keep_agent_link_make(text, text, text, int), public.keep_agent_items_put(text, jsonb), public.keep_agent_revoke(text), public.keep_agent_choices_since(bigint) from public, anon;
grant execute on function public.keep_agent_link_make(text, text, text, int), public.keep_agent_items_put(text, jsonb), public.keep_agent_revoke(text), public.keep_agent_choices_since(bigint) to authenticated;
revoke all on function public.keep_agent_view(text), public.keep_agent_choose(text, uuid, text) from public;
grant execute on function public.keep_agent_view(text), public.keep_agent_choose(text, uuid, text) to anon, authenticated;
