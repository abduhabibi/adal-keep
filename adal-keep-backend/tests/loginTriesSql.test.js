import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync, spawn } from 'child_process'
import { fileURLToPath } from 'url'

// Wrong-try counters that count (2026-12-02): adal-admin/supabase/keep-login-tries.sql in a real Postgres (a throw-away
// cluster in a temp folder, never Supabase) on a stand-in for Supabase's auth and tables. Each call runs in its own
// transaction, committed as PostgREST commits it (a raise undoes it; response.status does not).
// Skipped on a PC without Postgres (initdb).
const SQL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-admin', 'supabase', 'keep-login-tries.sql')

const bindir = (() => {
  const r = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' })
  const dirs = [r.status === 0 ? r.stdout.trim() : '', ...(fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql').sort().reverse().map(v => `/usr/lib/postgresql/${v}/bin`) : [])]
  return dirs.find(d => d && fs.existsSync(path.join(d, 'initdb')) && fs.existsSync(path.join(d, 'postgres'))) || null
})()

const AG = '00000000-0000-0000-0000-00000000000a'
const PC = '00000000-0000-0000-0000-0000000000c1'      // a new device signing in to the agency
const PC2 = '00000000-0000-0000-0000-0000000000c2'     // another device: its own count
const PHONE = '00000000-0000-0000-0000-0000000000f0'   // a phone of the agency, signing an employee in

const STUB = `
create role authenticated nologin;
create role anon nologin;
create schema auth;
create schema extensions;
create extension pgcrypto schema extensions;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, extensions to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.agencies (id uuid primary key references auth.users, name text not null);
create table public.keep_devices (user_id uuid primary key references auth.users, agency_id uuid not null references auth.users, name text,
  login_user text, revoked boolean not null default false, signed_out boolean not null default false);
create table public.keep_join_tries (user_id uuid primary key references auth.users on delete cascade, n int not null default 0, since timestamptz not null default now());
create table public.keep_agency_accounts (agency_id uuid primary key references auth.users, username text unique not null, pass_hash text not null,
  disabled boolean not null default false, signout_epoch int not null default 0, updated_at timestamptz default now());
create table public.keep_users (agency_id uuid not null references auth.users, username text not null, name text, pass_hash text not null,
  disabled boolean not null default false, primary key (agency_id, username));
create table public.keep_pcs (agency_id uuid not null references auth.users, pc_id text not null, name text, ips jsonb, port int, seen_at timestamptz default now());
create function public.keep_agency() returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select agency_id from keep_devices where user_id = auth.uid() and not revoked),
    case when exists (select 1 from keep_devices where user_id = auth.uid()) then null else auth.uid() end) $$;
insert into auth.users values ('${AG}'), ('${PC}'), ('${PC2}'), ('${PHONE}');
insert into public.agencies values ('${AG}', 'Adal Nuzla Addis');
insert into public.keep_agency_accounts (agency_id, username, pass_hash) values ('${AG}', 'addis', extensions.crypt('Right@1', extensions.gen_salt('bf')));
insert into public.keep_users (agency_id, username, name, pass_hash) values ('${AG}', 'hana', 'Hana', extensions.crypt('Hana@1', extensions.gen_salt('bf')));
insert into public.keep_devices (user_id, agency_id, name) values ('${PHONE}', '${AG}', 'Phone');
grant usage on schema public to authenticated;
`

let dir, port, pg
const psql = (sql) => {
  const r = spawnSync(path.join(bindir, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', timeout: 30000 })
  if (r.status !== 0) { const e = new Error((r.stderr || '').replace(/^psql:[^:]*:\d+: /gm, '').trim()); throw e }
  return r.stdout.trim()
}
// One call as PostgREST makes it: one transaction as that device; an error rolls it back, else it is committed.
// → { status, body } (status: the response.status the function set, else 200; a raise: 400 + its message).
const call = (who, fn) => {
  try {
    const out = psql(`begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '${who}', true) \\g /dev/null
select ${fn}::text || chr(9) || coalesce(nullif(current_setting('response.status', true), ''), '200');
commit;`).split('\n').pop().split('\t')
    return { status: Number(out[1]), body: JSON.parse(out[0]) }
  } catch (e) { return { status: 400, body: { message: e.message.replace(/^ERROR:\s*/, '') }, raised: true } }
}
const login = (who, pass) => call(who, `keep_login('addis', '${pass}', 'PC')`)
const staff = (pass) => call(PHONE, `keep_employee_login('hana', '${pass}')`)
const tries = (who) => psql(`select coalesce((select n from keep_join_tries where user_id = '${who}'), 0)`)
const anHourLater = (who) => psql(`update keep_join_tries set since = since - interval '61 minutes' where user_id = '${who}'`)

test('wrong-try counters count: 10 in an hour stop that device for the hour', { skip: !bindir && 'no Postgres on this PC' }, async (t) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-tries-pg-'))
  port = 20000 + Math.floor(Math.random() * 20000)
  const init = spawnSync(path.join(bindir, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'postgres', '-A', 'trust', '--no-sync'], { encoding: 'utf8', timeout: 60000 })
  assert.equal(init.status, 0, init.stderr)
  pg = spawn(path.join(bindir, 'postgres'), ['-D', path.join(dir, 'data'), '-p', String(port), '-k', dir, '-c', 'listen_addresses=', '-c', 'fsync=off'], { stdio: 'ignore' })
  for (let i = 0; i < 100; i++) {
    if (spawnSync(path.join(bindir, 'pg_isready'), ['-h', dir, '-p', String(port)]).status === 0) break
    await new Promise(r => setTimeout(r, 100))
  }
  t.after(() => { try { pg.kill('SIGINT') } catch {} ; setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500) })
  psql(STUB)
  const rows = () => psql(`select (select count(*) from keep_agency_accounts) || '/' || (select count(*) from keep_users) || '/' || (select count(*) from keep_devices)`)
  const before = rows()
  psql(fs.readFileSync(SQL, 'utf8'))
  psql(fs.readFileSync(SQL, 'utf8'))   // safe to run again
  assert.equal(rows(), before, 'no data changed')

  await t.test('agency sign-in: a wrong password is still an error, and is counted', () => {
    const r = login(PC, 'nope')
    assert.equal(r.status, 400)
    assert.equal(r.body.message, 'Wrong username or password.')   // (what the phone's sign-in page shows, as before)
    assert.equal(r.body.agency, undefined)
    assert.equal(tries(PC), '1')
    assert.equal(psql(`select count(*) from keep_devices where user_id = '${PC}'`), '0', 'not signed in')
  })

  await t.test('the 11th try is refused, even with the right password; another device is not', () => {
    for (let i = 2; i <= 10; i++) assert.equal(login(PC, 'nope').status, 400)
    assert.equal(tries(PC), '10')
    const eleventh = login(PC, 'Right@1')
    assert.ok(eleventh.raised); assert.match(eleventh.body.message, /Too many wrong tries/)
    assert.equal(psql(`select count(*) from keep_devices where user_id = '${PC}'`), '0')
    const other = login(PC2, 'Right@1')
    assert.equal(other.status, 200); assert.equal(other.body.agency, AG)
  })

  await t.test('an hour later the right password works, and the count is cleared', () => {
    anHourLater(PC)
    const r = login(PC, 'Right@1')
    assert.equal(r.status, 200)
    assert.deepEqual([r.body.agency, r.body.username, r.body.name], [AG, 'addis', 'Adal Nuzla Addis'])
    assert.equal(tries(PC), '0')
    assert.equal(psql(`select login_user from keep_devices where user_id = '${PC}'`), 'addis')
  })

  await t.test('an hour later a wrong try starts a new count', () => {
    for (let i = 0; i < 3; i++) login(PC2, 'nope')
    anHourLater(PC2)
    login(PC2, 'nope')
    assert.equal(tries(PC2), '1')
  })

  await t.test('employee sign-in on the phone: the same rule', () => {
    const r = staff('nope')
    assert.equal(r.status, 400); assert.equal(r.body.message, 'Wrong password.')   // (lib/phoneStaff.js matches "Wrong password")
    for (let i = 2; i <= 10; i++) staff('nope')
    assert.equal(tries(PHONE), '10')
    assert.match(staff('Hana@1').body.message, /Too many wrong tries/)
    anHourLater(PHONE)
    const ok = staff('Hana@1')
    assert.equal(ok.status, 200); assert.deepEqual(ok.body, { username: 'hana', name: 'Hana' })
    assert.equal(tries(PHONE), '0')
  })

  await t.test('the counter is not callable by a device itself', () => {
    const r = call(PC2, 'keep_count_wrong_try()')
    assert.ok(r.raised); assert.match(r.body.message, /permission denied/)
  })
})
