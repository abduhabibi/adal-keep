-- code-router.sql — one Adal number gets the sign-in codes of every agency (the owner, 2026-12-01).
-- Run once in Adal's Supabase (SQL editor). Safe to run again.
--
--  adal_code_waits       a robot at a code page: agency, site, account, masked number, run, PC, since — never a
--                        password. Each agency writes and reads only its own rows.
--  adal_code_deliveries  a code given to one waiting sign-in: read only by that agency (its PCs and phones).
--  adal_code_loose       a code no single sign-in waited for: seen only by Adal (Admin), deleted after 10 minutes.
--  adal_code_phones      the Adal phones that may hand in codes (Adal adds them).
--  adal_route_code(...)  the phone hands in a code: to the one waiting sign-in of its site, else loose. Never guessed.
--  adal_code_site_busy() one queue a site across agencies: true while another sign-in of the site waits (no data).
-- Codes, waits and loose texts are deleted after 10 minutes.
--
-- After running it: the Adal codes phone's own sign-in (its user id, Authentication → Users) is added once:
--   insert into public.adal_code_phones (user_id, name) values ('<the phone user''s id>', 'Adal codes phone');
-- Tested on a plain Postgres: psql -f tests/code-router.test.sql (tests/code-router.setup.sql stands in for auth).

create table if not exists public.adal_code_waits (
  id bigserial primary key,
  agency_id uuid not null default auth.uid(),
  wait_key text not null,
  site text not null,
  account text not null default '',
  masked text not null default '',
  run_id bigint,
  pc text not null default '',
  since timestamptz not null default now(),
  unique (agency_id, wait_key)
);
create index if not exists adal_code_waits_site on public.adal_code_waits (site, since);

create table if not exists public.adal_code_deliveries (
  id bigserial primary key,
  agency_id uuid not null,
  wait_key text not null,
  site text not null,
  account text not null default '',
  pc text not null default '',
  run_id bigint,
  code text not null,
  created_at timestamptz not null default now()
);
create index if not exists adal_code_deliveries_agency on public.adal_code_deliveries (agency_id, id);

create table if not exists public.adal_code_loose (
  id bigserial primary key,
  code text not null,
  site text not null default '',
  sender text not null default '',
  sim int not null default 0,
  why text not null default '',
  got_at timestamptz not null default now()
);

create table if not exists public.adal_code_phones (
  user_id uuid primary key,
  name text not null default '',
  added_at timestamptz not null default now()
);

alter table public.adal_code_waits enable row level security;
alter table public.adal_code_deliveries enable row level security;
alter table public.adal_code_loose enable row level security;
alter table public.adal_code_phones enable row level security;

-- Waits: the agency's own PCs (signed in as the agency) only.
drop policy if exists adal_code_waits_own on public.adal_code_waits;
create policy adal_code_waits_own on public.adal_code_waits for all
  using (agency_id = auth.uid()) with check (agency_id = auth.uid());
drop policy if exists adal_code_waits_adal on public.adal_code_waits;
create policy adal_code_waits_adal on public.adal_code_waits for select using (public.is_admin());

-- Deliveries: read by the agency (its PCs and its phones), taken away by its PCs; written only by adal_route_code.
drop policy if exists adal_code_deliveries_read on public.adal_code_deliveries;
create policy adal_code_deliveries_read on public.adal_code_deliveries for select using (agency_id = public.keep_agency());
drop policy if exists adal_code_deliveries_take on public.adal_code_deliveries;
create policy adal_code_deliveries_take on public.adal_code_deliveries for delete using (agency_id = auth.uid());

-- Loose codes and the phones: Adal only.
drop policy if exists adal_code_loose_adal on public.adal_code_loose;
create policy adal_code_loose_adal on public.adal_code_loose for select using (public.is_admin());
drop policy if exists adal_code_phones_adal on public.adal_code_phones;
create policy adal_code_phones_adal on public.adal_code_phones for all using (public.is_admin()) with check (public.is_admin());

-- 10 minutes, then gone.
create or replace function public.adal_code_clean() returns void
language sql security definer set search_path = public as $$
  delete from adal_code_waits where since < now() - interval '10 minutes';
  delete from adal_code_deliveries where created_at < now() - interval '10 minutes';
  delete from adal_code_loose where got_at < now() - interval '10 minutes';
$$;

-- The site of a text: its sender first, then its words ('' when none).
create or replace function public.adal_code_site(p_sender text, p_text text) returns text
language sql immutable as $$
  select coalesce(
    (select k from (values (1, 'lmis', '(lmis|labou?r market|molsa|mols\y|ministry of labou?r)'), (2, 'musaned', '(musaned|مساند|wahid|qiwa)'),
      (3, 'tasheer', '(tasheer|tas-?heel|تأشير)'), (4, 'mofa', '(enjaz|mofa|إنجاز|ministry of foreign)'), (5, 'wafid', '(wafid|gamca|وافد)')) s(o, k, rx)
      where coalesce(p_sender, '') ~* rx order by o limit 1),
    (select k from (values (1, 'lmis', '(lmis|labou?r market|molsa|mols\y|ministry of labou?r)'), (2, 'musaned', '(musaned|مساند|wahid|qiwa)'),
      (3, 'tasheer', '(tasheer|tas-?heel|تأشير)'), (4, 'mofa', '(enjaz|mofa|إنجاز|ministry of foreign)'), (5, 'wafid', '(wafid|gamca|وافد)')) s(o, k, rx)
      where coalesce(p_text, '') ~* rx order by o limit 1),
    '')
$$;

-- The phone hands in a code. p_phone: the number of the SIM that got it (the phone's own setting), '' when not known.
-- → 'delivered' | 'loose: <why>'
create or replace function public.adal_route_code(p_code text, p_sender text, p_text text, p_sim int, p_received timestamptz, p_phone text default '')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  v_site text;
  v_tail text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 3);
  v_n int;
  w adal_code_waits;
begin
  if not exists (select 1 from adal_code_phones where user_id = auth.uid()) then raise exception 'not an Adal codes phone'; end if;
  perform adal_code_clean();
  if v_code = '' then v_code := coalesce(substring(coalesce(p_text, '') from '(?<![0-9])([0-9]{4,8})(?![0-9])'), ''); end if;
  if length(v_code) < 4 or length(v_code) > 8 then return 'loose: no code in it'; end if;
  v_site := adal_code_site(p_sender, p_text);
  if v_site = '' then
    insert into adal_code_loose (code, site, sender, sim, why) values (v_code, '', left(coalesce(p_sender, ''), 40), coalesce(p_sim, 0), 'the site is not known');
    return 'loose: the site is not known';
  end if;
  -- The waiting sign-ins of that site (all agencies), from before the text (30 s of slack), within 10 minutes.
  create temporary table if not exists adal_cand on commit drop as select * from adal_code_waits limit 0;
  delete from adal_cand;
  insert into adal_cand select * from adal_code_waits
    where site = v_site and since <= greatest(coalesce(p_received, now()), now()) + interval '30 seconds' and since >= now() - interval '10 minutes';
  -- The SIM's number against the number the site showed (its last 3 digits), when it tells them apart.
  if v_tail <> '' and exists (select 1 from adal_cand where right(regexp_replace(masked, '\D', '', 'g'), 3) = v_tail) then
    delete from adal_cand where right(regexp_replace(masked, '\D', '', 'g'), 3) is distinct from v_tail;
  end if;
  select count(*) into v_n from adal_cand;
  if v_n <> 1 then
    insert into adal_code_loose (code, site, sender, sim, why) values (v_code, v_site, left(coalesce(p_sender, ''), 40), coalesce(p_sim, 0),
      case when v_n = 0 then 'no waiting sign-in' else v_n || ' sign-ins of ' || v_site || ' wait — not guessed' end);
    return 'loose: ' || case when v_n = 0 then 'no waiting sign-in' else 'not guessed' end;
  end if;
  select * into w from adal_cand limit 1;
  insert into adal_code_deliveries (agency_id, wait_key, site, account, pc, run_id, code) values (w.agency_id, w.wait_key, w.site, w.account, w.pc, w.run_id, v_code);
  delete from adal_code_waits where id = w.id;
  return 'delivered';
end $$;

-- One queue a site across agencies: another sign-in of the site waits (only yes or no; nobody's details).
create or replace function public.adal_code_site_busy(p_site text, p_key text default '') returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from adal_code_waits where site = p_site and since >= now() - interval '10 minutes'
    and not (agency_id = auth.uid() and wait_key = coalesce(p_key, '')))
$$;

revoke all on function public.adal_route_code(text, text, text, int, timestamptz, text) from public;
grant execute on function public.adal_route_code(text, text, text, int, timestamptz, text) to authenticated;
revoke all on function public.adal_code_site_busy(text, text) from public;
grant execute on function public.adal_code_site_busy(text, text) to authenticated;
revoke all on function public.adal_code_clean() from public;
grant select, insert, update, delete on public.adal_code_waits to authenticated;
grant select, delete on public.adal_code_deliveries to authenticated;
grant select on public.adal_code_loose to authenticated;
grant select, insert, delete on public.adal_code_phones to authenticated;
grant usage on sequence public.adal_code_waits_id_seq to authenticated;
