/**
 * Usage, the numbers Adal Keep Admin shows (2026-12-01): an agency's PC counts what it did (rows of its database,
 * the robots' runs, the clicks it counted) per day for 90 days, all time in total; Admin adds up an agency's accounts
 * (a new PC is a second account with the same PC number). Exact numbers from known rows.
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-usage-'))
const { default: knex } = await import('knex')
const db = knex({ client: 'sqlite3', connection: { filename: path.join(dir, 'u.sqlite') }, useNullAsDefault: true })
const U = await import('../src/services/featureUse.js')
let demo
after(async () => { await db.destroy(); demo?.stop(); fs.rmSync(dir, { recursive: true, force: true }) })

const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const DAY = 86400000, now = Date.now(), today = day(now), yesterday = day(now - DAY)
let report

test('the PC counts exactly: rows by their local day (ISO text and milliseconds), robots by name, clicks; 90 days kept', async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('created_at') })
  await db.schema.createTable('files', t => { t.increments('id'); t.bigInteger('created_at') })
  await db.schema.createTable('automation_queue', t => { t.increments('id'); t.string('workflow_id'); t.string('created_at') })
  await db.schema.createTable('feature_use', t => { t.string('day'); t.string('feature'); t.integer('count'); t.unique(['day', 'feature']) })
  // 3 girls today (one stored as milliseconds would be in files; here all ISO), 1 yesterday, 1 a hundred days ago.
  const iso = (ms) => new Date(ms).toISOString()
  await db('profiles').insert([{ created_at: iso(now - 60e3) }, { created_at: iso(now - 120e3) }, { created_at: iso(now - 180e3) }, { created_at: iso(now - DAY) }, { created_at: iso(now - 100 * DAY) }])
  // Documents with milliseconds: 2 today, 1 yesterday.
  await db('files').insert([{ created_at: now - 1000 }, { created_at: now - 2000 }, { created_at: now - DAY }])
  // Robots: 2 LMIS uploads today, 1 Musaned yesterday.
  await db('automation_queue').insert([{ workflow_id: 'lmis_upload', created_at: iso(now) }, { workflow_id: 'lmis_upload', created_at: iso(now - 5000) }, { workflow_id: 'musaned_registration', created_at: iso(now - DAY) }])
  // Clicks counted by the PC's own pages: 2 profiles opened; a failed one (404) and an unknown path are not counted.
  const click = (method, url, status = 200) => { const h = {}; const res = { statusCode: status, on: (e, f) => { h[e] = f } }; U.featureUseMiddleware({ method, originalUrl: url }, res, () => {}); h.finish() }
  click('POST', '/api/profiles/7/opened'); click('POST', '/api/profiles/8/opened'); click('POST', '/api/profiles/9/opened', 404); click('GET', '/api/nothing/here')
  report = await U.usageReport(db)
  const f = (name) => report.features.find(x => x.f === name)
  assert.equal(f('Profile added').total, 5)
  assert.equal(f('Profile added').d[today] || 0, day(now - 180e3) === today ? 3 : f('Profile added').d[today])   // (just after midnight: some fall on yesterday)
  assert.equal(Object.values(f('Profile added').d).reduce((a, b) => a + b, 0), 4, 'the girl of 100 days ago is in the total, not in the 90 days')
  assert.equal(f('Document uploaded').total, 3)
  assert.equal(f('Document uploaded').d[yesterday], 1, 'milliseconds counted on their local day')
  const robots = report.features.filter(x => x.g === 'Robots')
  assert.equal(robots.reduce((a, r) => a + r.total, 0), 3)
  assert.equal(robots.length, 2, 'one line per robot')
  assert.equal(f('Profile opened').total, 2)
  assert.equal(f('Profile opened').d[today], 2)
  assert.equal(report.days, 90)
  // Counted clicks are kept (flushed into feature_use), not counted twice by a second report.
  assert.equal((await U.usageReport(db)).features.find(x => x.f === 'Profile opened').total, 2)
})

test('Admin shows those numbers, an agency on two accounts (a new PC) added up', async () => {
  demo = await (await import(pathToFileURL(path.join(REPO, 'adal-admin', 'tests', 'demo.mjs')).href)).startDemo()
  const sb = async (method, p, body, headers = {}) => { const r = await fetch(`http://127.0.0.1:${demo.fake.server.address().port}/rest/v1/${p}`, { method, headers: { apikey: 'demo', Authorization: 'Bearer demo', 'Content-Type': 'application/json', Prefer: 'return=representation', ...headers }, body: body && JSON.stringify(body) }); return r.json().catch(() => null) }
  const [a] = await sb('GET', 'agencies?pc_number=eq.500005&select=id,name')
  assert.ok(a?.id, 'the demo has the agency of PC 500005')
  const second = (await import('crypto')).randomUUID()
  await sb('POST', 'agencies', { id: second, name: a.name, pc_number: '500005', is_admin: false, banned: false, created_at: new Date().toISOString(), last_seen: new Date().toISOString() })
  assert.equal((await sb('GET', 'agencies?pc_number=eq.500005&select=id')).length, 2, 'a second account for the same PC number')
  const other = { ...report, at: new Date(now - 60e3).toISOString(), features: [{ g: 'Profiles', f: 'Profile added', total: 10, d: { [today]: 2 } }] }
  await sb('POST', 'keep_meta', [{ agency_id: a.id, key: '/_usage', data: report, updated_at: report.at }, { agency_id: second, key: '/_usage', data: other, updated_at: other.at }], { Prefer: 'resolution=merge-duplicates,return=minimal' })
  const r = await fetch(demo.base + '/api/usage', { headers: { cookie: demo.cookie } })
  assert.equal(r.status, 200)
  const row = (await r.json()).find(x => x.pc_number === '500005')
  assert.ok(row?.usage, 'Admin shows usage for it')
  const pa = row.usage.features.find(x => x.f === 'Profile added')
  assert.equal(pa.total, 5 + 10, 'both accounts added up')
  assert.equal(pa.d[today], (report.features.find(x => x.f === 'Profile added').d[today] || 0) + 2)
  assert.equal(row.usage.features.find(x => x.f === 'Document uploaded').total, 3)
  assert.equal(row.usage.at, report.at > other.at ? report.at : other.at, 'the newest report time')
})
