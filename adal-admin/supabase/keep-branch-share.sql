-- ===========================================================================
-- Branches: link with one password, share a profile with one click (2026-12-02, the owner: "make me able to add only
-- 1 password, and choose a best way to connect branches and share each other a profile").
-- Run after keep-sync.sql (keep_join_tries). Safe to run again. Separate from branch-links.sql (not used by this).
--
-- keep_branch_codes  a link password one agency made (only its SHA-256: the password is long and random, made by the
--                    PC), for 24 hours, used once.
-- keep_branch_pairs  two linked agencies (a row each way).
-- keep_branch_mail   "a profile for you": who to whom, her name, the Telegram pieces (locked with the two branches'
--                    own key, which never comes here) — the receiving PC takes it in and marks it taken.
-- Nobody reads these tables directly: only through the functions below, as the agency's own PC (never a phone).
-- Adal Keep Admin (the service key) sees the links.
-- ===========================================================================

create table if not exists public.keep_branch_codes (
  code_hash  text primary key,
  agency_id  uuid not null references auth.users on delete cascade,
  made_at    timestamptz not null default now(),
  until      timestamptz not null default now() + interval '24 hours',
  used_by    uuid,
  used_at    timestamptz
);
create table if not exists public.keep_branch_pairs (
  agency_id  uuid not null references auth.users on delete cascade,
  other_id   uuid not null references auth.users on delete cascade,
  code_hash  text,
  made_at    timestamptz not null default now(),
  primary key (agency_id, other_id)
);
create table if not exists public.keep_branch_mail (
  id          uuid primary key default gen_random_uuid(),
  from_agency uuid not null references auth.users on delete cascade,
  to_agency   uuid not null references auth.users on delete cascade,
  name        text,
  pieces      jsonb not null,
  bytes       bigint,
  made_at     timestamptz not null default now(),
  taken_at    timestamptz
);
create index if not exists keep_branch_mail_open on public.keep_branch_mail (to_agency, taken_at);
alter table public.keep_branch_codes enable row level security;
alter table public.keep_branch_pairs enable row level security;
alter table public.keep_branch_mail enable row level security;

-- The agency's own PC (signed in as the agency itself), never one of its phones.
create or replace function public.keep_branch_me() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from keep_devices where user_id = auth.uid()) then raise exception 'Only on a PC of the agency.'; end if;
  return auth.uid();
end $$;

-- A new link password (its hash): at most 5 open ones per agency.
create or replace function public.keep_branch_code(p_hash text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me(); u timestamptz;
begin
  if p_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad code'; end if;
  delete from keep_branch_codes where agency_id = me and (until < now() or used_at is not null);
  if (select count(*) from keep_branch_codes where agency_id = me) >= 5 then raise exception 'Too many open link passwords — use one first, or wait a day.'; end if;
  insert into keep_branch_codes (code_hash, agency_id) values (p_hash, me) returning until into u;
  return u;
end $$;

-- The other branch types the password: the two are linked both ways ({agency, name}; {error} when not). 10 wrong tries
-- in an hour stop it for the hour.
create or replace function public.keep_branch_join(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me(); c keep_branch_codes; t keep_join_tries;
begin
  select * into t from keep_join_tries where user_id = me;
  if t.n >= 10 and t.since > now() - interval '1 hour' then raise exception 'Too many wrong tries — wait an hour.'; end if;
  select * into c from keep_branch_codes where code_hash = p_hash;
  if c is null or c.used_at is not null or c.until < now() then
    insert into keep_join_tries (user_id, n, since) values (me, 1, now())
      on conflict (user_id) do update set n = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.n + 1 else 1 end,
        since = case when keep_join_tries.since > now() - interval '1 hour' then keep_join_tries.since else now() end;
    -- (Returned, not raised: a raise would undo the counted try.)
    return jsonb_build_object('error', 'That link password is wrong, used or older than a day.');
  end if;
  if c.agency_id = me then return jsonb_build_object('error', 'That is your own link password: give it to the other branch.'); end if;
  update keep_branch_codes set used_by = me, used_at = now() where code_hash = p_hash;
  insert into keep_branch_pairs (agency_id, other_id, code_hash) values (me, c.agency_id, p_hash), (c.agency_id, me, p_hash)
    on conflict (agency_id, other_id) do update set code_hash = excluded.code_hash, made_at = now();
  return jsonb_build_object('agency', c.agency_id, 'name', (select name from agencies where id = c.agency_id));
end $$;

create or replace function public.keep_branch_list() returns table (other_id uuid, name text, code_hash text, made_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.other_id, a.name, p.code_hash, p.made_at from keep_branch_pairs p left join agencies a on a.id = p.other_id
  where p.agency_id = keep_branch_me() order by p.made_at
$$;

create or replace function public.keep_branch_unlink(p_other uuid) returns void
language sql security definer set search_path = public as $$
  delete from keep_branch_pairs where (agency_id = keep_branch_me() and other_id = p_other) or (agency_id = p_other and other_id = keep_branch_me());
$$;

-- A profile for a linked branch (only a linked one).
create or replace function public.keep_branch_send(p_to uuid, p_name text, p_pieces jsonb, p_bytes bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := keep_branch_me(); id uuid;
begin
  if not exists (select 1 from keep_branch_pairs where agency_id = me and other_id = p_to) then raise exception 'Not linked with that branch.'; end if;
  if jsonb_typeof(p_pieces) <> 'array' or jsonb_array_length(p_pieces) = 0 or jsonb_array_length(p_pieces) > 500 then raise exception 'bad pieces'; end if;
  insert into keep_branch_mail (from_agency, to_agency, name, pieces, bytes) values (me, p_to, left(p_name, 120), p_pieces, p_bytes) returning keep_branch_mail.id into id;
  return id;
end $$;

-- What came for this agency and is not taken yet (from a branch it is still linked with).
create or replace function public.keep_branch_inbox() returns table (id uuid, from_agency uuid, from_name text, name text, pieces jsonb, bytes bigint, made_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.from_agency, a.name, m.name, m.pieces, m.bytes, m.made_at from keep_branch_mail m left join agencies a on a.id = m.from_agency
  where m.to_agency = keep_branch_me() and m.taken_at is null
    and exists (select 1 from keep_branch_pairs p where p.agency_id = m.to_agency and p.other_id = m.from_agency)
  order by m.made_at limit 20
$$;

create or replace function public.keep_branch_taken(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update keep_branch_mail set taken_at = now() where id = p_id and to_agency = keep_branch_me();
$$;

grant execute on function public.keep_branch_code(text), public.keep_branch_join(text), public.keep_branch_list(), public.keep_branch_unlink(uuid),
  public.keep_branch_send(uuid, text, jsonb, bigint), public.keep_branch_inbox(), public.keep_branch_taken(uuid) to authenticated;
