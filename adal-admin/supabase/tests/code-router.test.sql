-- Test of code-router.sql on a plain Postgres (a stand-in for Supabase's auth): psql -v ON_ERROR_STOP=1 -f this.
\set ON_ERROR_STOP 1
\ir code-router.setup.sql
set role authenticated;

-- Two agencies wait at once, each on LMIS but with a different number; B also on Tasheer.
select set_config('request.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
insert into adal_code_waits (wait_key, site, account, masked, run_id, pc) values ('k1', 'lmis', 'nuzla', '+2519****0111', 1, 'DESKTOP-1ACAO6S');
select set_config('request.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
insert into adal_code_waits (wait_key, site, account, masked, run_id, pc) values ('k2', 'lmis', 'ZAD', '+2519****0222', 2, 'PC-B');
insert into adal_code_waits (wait_key, site, account, run_id, pc) values ('k3', 'tasheer', 'Zad T', 3, 'PC-B');
-- B sees only its own waits; A's are not there for it.
do $$ begin assert (select count(*) from adal_code_waits) = 2, 'B sees only its own waits'; end $$;
-- One queue a site across agencies: B's LMIS sign-in sees another waits (yes/no only).
do $$ begin assert adal_code_site_busy('lmis', 'k2'), 'another agency''s LMIS sign-in waits'; assert not adal_code_site_busy('wafid', ''), 'nothing on Wafid'; end $$;
-- An agency cannot hand in codes.
do $$ begin perform adal_route_code('123456', 'LMIS', '', 1, now(), ''); assert false, 'an agency handed in a code'; exception when raise_exception then null; end $$;

-- The Adal codes phone: two of LMIS wait (A and B) — the SIM's number tells them apart.
select set_config('request.uid', '99999999-0000-0000-0000-000000000000', false);
do $$ begin assert adal_route_code('', 'LMIS', 'Your LMIS code is 482913', 2, now(), '0911000222') = 'delivered', 'to B by its number'; end $$;
-- Now only A's LMIS waits: no number needed.
do $$ begin assert adal_route_code('111111', 'LMIS', '', 1, now(), '') = 'delivered', 'to A'; end $$;
-- Two sites at once: Tasheer's text goes to Tasheer's sign-in.
do $$ begin assert adal_route_code('', 'Tasheer', 'OTP 5555', 1, now(), '') = 'delivered', 'to B Tasheer'; end $$;
-- A late text: nobody waits any more → loose.
do $$ begin assert adal_route_code('777777', 'LMIS', '', 1, now(), '') like 'loose: no waiting%', 'loose'; end $$;
do $$ begin assert (select count(*) from adal_code_deliveries) = 0, 'the phone reads no deliveries'; assert (select count(*) from adal_code_loose) = 0, 'the phone reads no loose codes'; end $$;

-- Each agency reads its own codes only.
select set_config('request.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
do $$ begin assert (select string_agg(site || ':' || account || ':' || code, ',' order by id) from adal_code_deliveries) = 'lmis:nuzla:111111', 'A gets only its code'; end $$;
do $$ begin assert (select count(*) from adal_code_loose) = 0, 'A never sees loose codes'; end $$;
select set_config('request.uid', 'a0a0a0a0-0000-0000-0000-000000000000', false);   -- A's phone
do $$ begin assert (select count(*) from adal_code_deliveries) = 1, 'A''s phone sees A''s code'; end $$;
select set_config('request.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
do $$ begin assert (select string_agg(site || ':' || account || ':' || code, ',' order by id) from adal_code_deliveries) = 'lmis:ZAD:482913,tasheer:Zad T:5555', 'B gets its two'; end $$;
-- B takes its codes away; it cannot take A's.
delete from adal_code_deliveries;
select set_config('request.uid', 'aaaaaaaa-0000-0000-0000-000000000000', false);
do $$ begin assert (select count(*) from adal_code_deliveries) = 1, 'A''s code still there'; end $$;

-- Two of one site, no number: never guessed.
insert into adal_code_waits (wait_key, site, account, run_id) values ('k4', 'musaned', 'Zad', 4);
select set_config('request.uid', 'bbbbbbbb-0000-0000-0000-000000000000', false);
insert into adal_code_waits (wait_key, site, account, run_id) values ('k5', 'musaned', 'Other', 5);
select set_config('request.uid', '99999999-0000-0000-0000-000000000000', false);
do $$ begin assert adal_route_code('2468', 'MUSANED', '', 1, now(), '') = 'loose: not guessed', 'not guessed'; end $$;

-- Adal sees the loose codes; 10 minutes later all is gone.
select set_config('request.uid', 'adad0000-0000-0000-0000-000000000000', false);
do $$ begin assert (select count(*) from adal_code_loose) = 2, 'Adal sees the loose codes'; end $$;
reset role;
update adal_code_loose set got_at = now() - interval '11 minutes';
update adal_code_waits set since = now() - interval '11 minutes';
update adal_code_deliveries set created_at = now() - interval '11 minutes';
select adal_code_clean();
do $$ begin assert (select count(*) from adal_code_loose) + (select count(*) from adal_code_waits) + (select count(*) from adal_code_deliveries) = 0, 'all gone after 10 minutes'; end $$;
select 'code-router.sql: all checks passed';
