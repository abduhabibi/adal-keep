import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync, spawn } from 'child_process'
import { fileURLToPath } from 'url'
import crypto from 'crypto'

// Branches linked with one password, profiles shared (2026-12-02): adal-admin/supabase/keep-branch-share.sql in a real
// Postgres (a throw-away cluster in a temp folder, never Supabase) on a stand-in for Supabase's auth.
// Skipped on a PC without Postgres (initdb).
const SQL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-admin', 'supabase', 'keep-branch-share.sql')

const bindir = (() => {
  const r = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' })
  const dirs = [r.status === 0 ? r.stdout.trim() : '', ...(fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql').sort().reverse().map(v => `/usr/lib/postgresql/${v}/bin`) : [])]
  return dirs.find(d => d && fs.existsSync(path.join(d, 'initdb')) && fs.existsSync(path.join(d, 'postgres'))) || null
})()

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
const C = '00000000-0000-0000-0000-00000000000c'
const PHONE = '00000000-0000-0000-0000-0000000000f0'

const STUB = `
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.agencies (id uuid primary key references auth.users, name text not null);
create table public.keep_devices (user_id uuid primary key references auth.users, agency_id uuid not null references auth.users, name text, revoked boolean not null default false);
create table public.keep_join_tries (user_id uuid primary key references auth.users on delete cascade, n int not null default 0, since timestamptz not null default now());
insert into auth.users values ('${A}'), ('${B}'), ('${C}'), ('${PHONE}');
insert into public.agencies (id, name) values ('${A}', 'Adal Nuzla Addis'), ('${B}', 'Adal Nuzla Adama'), ('${C}', 'Other Agency');
insert into public.keep_devices values ('${PHONE}', '${A}', 'Phone', false);
grant usage on schema public to authenticated;
`


let dir, port, pg
const psql = (sql, { as = null } = {}) => {
  const pre = as ? `set role authenticated; select set_config('request.jwt.claim.sub', '${as}', false) \\g /dev/null\n` : ''
  const r = spawnSync(path.join(bindir, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: pre + sql, encoding: 'utf8', timeout: 30000 })
  if (r.status !== 0) { const e = new Error((r.stderr || '').replace(/^psql:[^:]*:\d+: /gm, '').trim()); e.sql = sql; throw e }
  return r.stdout.trim()
}
const as = (who, sql) => psql(sql, { as: who })
const one = (who, sql) => as(who, sql).split('\n').pop()
const H = (c) => crypto.createHash('sha256').update(c).digest('hex')

test('branches: one link password, a profile shared', { skip: !bindir && 'no Postgres on this PC' }, async (t) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-bshare-pg-'))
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
  psql(fs.readFileSync(SQL, 'utf8'))
  psql(fs.readFileSync(SQL, 'utf8'))   // safe to run again

  const CODE = 'LINK-AAAA-BBBB-CCCC-DDDD'
  await t.test('one password links the two, both ways; a phone cannot; nobody reads the tables', () => {
    as(A, `select keep_branch_code('${H(CODE)}')`)
    assert.throws(() => as(PHONE, `select keep_branch_code('${H('x')}')`), /Only on a PC/)
    assert.match(one(A, `select keep_branch_join('${H(CODE)}')`), /your own link password/)
    assert.match(one(C, `select keep_branch_join('${H('LINK-WRONG')}')`), /wrong, used or older/)
    const r = JSON.parse(one(B, `select keep_branch_join('${H(CODE)}')`))
    assert.deepEqual(r, { agency: A, name: 'Adal Nuzla Addis' })
    assert.equal(as(A, `select name || '|' || code_hash from keep_branch_list()`), `Adal Nuzla Adama|${H(CODE)}`)
    assert.equal(as(B, `select name from keep_branch_list()`), 'Adal Nuzla Addis')
    assert.equal(as(C, `select count(*) from keep_branch_list()`), '0')
    assert.match(one(C, `select keep_branch_join('${H(CODE)}')`), /wrong, used or older/)   // used once
    for (const tbl of ['keep_branch_codes', 'keep_branch_pairs', 'keep_branch_mail']) assert.throws(() => as(A, `select * from ${tbl}`), /permission denied/)
  })

  let mid
  await t.test('a profile goes only to a linked branch, and only it takes it', () => {
    assert.throws(() => as(A, `select keep_branch_send('${C}', 'X', '["f1"]', 10)`), /Not linked/)
    mid = one(A, `select keep_branch_send('${B}', 'TEST GIRL 1', '["f1","f2"]', 12345)`)
    assert.equal(as(C, `select count(*) from keep_branch_inbox()`), '0')
    assert.equal(as(A, `select count(*) from keep_branch_inbox()`), '0')
    const got = JSON.parse(one(B, `select row_to_json(i) from keep_branch_inbox() i`))
    assert.deepEqual([got.from_name, got.name, got.pieces, got.bytes], ['Adal Nuzla Addis', 'TEST GIRL 1', ['f1', 'f2'], 12345])
    as(C, `select keep_branch_taken('${mid}')`)   // not C's: nothing happens
    assert.equal(as(B, `select count(*) from keep_branch_inbox()`), '1')
    as(B, `select keep_branch_taken('${mid}')`)
    assert.equal(as(B, `select count(*) from keep_branch_inbox()`), '0')
  })

  await t.test('unlink ends it for both: nothing more is sent or taken', () => {
    one(B, `select keep_branch_send('${A}', 'TEST GIRL 2', '["f3"]', 1)`)
    as(A, `select keep_branch_unlink('${B}')`)
    assert.equal(as(B, `select count(*) from keep_branch_list()`), '0')
    assert.equal(as(A, `select count(*) from keep_branch_inbox()`), '0')
    assert.throws(() => as(B, `select keep_branch_send('${A}', 'X', '["f"]', 1)`), /Not linked/)
  })

  await t.test('ten wrong passwords stop that agency for the hour; five open passwords at most', () => {
    for (let i = 0; i < 8; i++) assert.match(one(C, `select keep_branch_join('${H('nope' + i)}')`), /wrong/)   // (2 wrong ones above)
    as(A, `select keep_branch_code('${H('LINK-NEW')}')`)
    assert.throws(() => as(C, `select keep_branch_join('${H('LINK-NEW')}')`), /Too many wrong tries/)
    for (let i = 0; i < 4; i++) as(A, `select keep_branch_code('${H('more' + i)}')`)
    assert.throws(() => as(A, `select keep_branch_code('${H('one too many')}')`), /Too many open/)
  })
})
