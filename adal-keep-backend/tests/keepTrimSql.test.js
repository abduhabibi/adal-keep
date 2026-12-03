import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync, spawn } from 'child_process'
import { fileURLToPath } from 'url'

// Wrong-try counters that count (2026-12-02): adal-admin/supabase/keep-trim.sql in a real Postgres (a throw-away
// cluster in a temp folder, never Supabase) on a stand-in for Supabase's auth and tables. Each call runs in its own
// transaction, committed as PostgREST commits it (a raise undoes it; response.status does not).
// Skipped on a PC without Postgres (initdb).
const SQL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-admin', 'supabase', 'keep-trim.sql')

const bindir = (() => {
  const r = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' })
  const dirs = [r.status === 0 ? r.stdout.trim() : '', ...(fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql').sort().reverse().map(v => `/usr/lib/postgresql/${v}/bin`) : [])]
  return dirs.find(d => d && fs.existsSync(path.join(d, 'initdb')) && fs.existsSync(path.join(d, 'postgres'))) || null
})()

let dir, port, pg
const psql = (sql) => {
  const r = spawnSync(path.join(bindir, 'psql'), ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', timeout: 30000 })
  if (r.status !== 0) { const e = new Error((r.stderr || '').replace(/^psql:[^:]*:\d+: /gm, '').trim()); throw e }
  return r.stdout.trim()
}

const STUB = `
create role authenticated nologin; create role anon nologin;
create table keep_changes (id bigserial primary key, agency_id uuid, kind text, payload jsonb, created_at timestamptz default now(), applied_at timestamptz);
create table keep_calls (id bigserial primary key, agency_id uuid, method text, path text, created_at timestamptz default now(), status text default 'new', answer jsonb);
create table keep_join_requests (id bigserial primary key, agency_id uuid, status text, created_at timestamptz default now(), decided_at timestamptz);
create table typing (conversation_id bigint, agency_id uuid, at timestamptz default now());
create table keep_meta (agency_id uuid, key text, data jsonb, updated_at timestamptz);
insert into keep_changes (kind, created_at, applied_at) values ('old taken', now() - interval '20 days', now() - interval '20 days'), ('old not taken', now() - interval '20 days', null), ('new taken', now(), now());
insert into keep_calls (path, created_at, status) values ('/old done', now() - interval '20 days', 'done'), ('/old late', now() - interval '30 days', 'late'), ('/old waiting', now() - interval '20 days', 'new'), ('/new done', now(), 'done');
insert into keep_join_requests (status, created_at, decided_at) values ('yes', now() - interval '20 days', now() - interval '20 days'), ('waiting', now() - interval '20 days', null);
insert into typing (conversation_id, at) values (1, now() - interval '2 days'), (2, now());
insert into keep_meta values (null, '/profiles/1', '{}', now() - interval '400 days');
`

test('old short-lived rows go, everything else stays', { skip: !bindir && 'no Postgres on this PC' }, async (t) => {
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
  psql(fs.readFileSync(SQL, 'utf8'))
  psql(fs.readFileSync(SQL, 'utf8'))   // safe to run again
  const r = JSON.parse(psql(`select keep_trim_old()`))
  assert.deepEqual([r.changes, r.calls, r.join_requests, r.typing], [1, 2, 1, 1])
  assert.equal(psql(`select string_agg(kind, ',' order by id) from keep_changes`), 'old not taken,new taken')
  assert.equal(psql(`select string_agg(path, ',' order by id) from keep_calls`), '/old waiting,/new done')
  assert.equal(psql(`select string_agg(status, ',') from keep_join_requests`), 'waiting')
  assert.equal(psql(`select count(*) from typing`), '1')
  assert.equal(psql(`select count(*) from keep_meta`), '1', 'profiles never touched, however old')
  assert.equal(JSON.parse(psql(`select keep_trim_old(1)`)).changes, 0, 'never fewer than 3 days')
  assert.throws(() => psql(`set role authenticated; select keep_trim_old()`), /permission denied/)
})
