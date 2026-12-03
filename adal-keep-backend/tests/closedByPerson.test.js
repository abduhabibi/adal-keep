/**
 * closedByPerson.test.js — the owner, 2026-12-03: "Chrome just opened by itself and opened the 5 tabs, after I closed
 * both Adal Keep and the Chrome. This should never ever happen again: if it is closed, rest for good. Sometimes it
 * duplicates tabs. And when I open it, it should immediately open the Chrome."
 *  - closed by the person → a round or a run comes: no browser starts (this PC's, a Companion's), no run is claimed,
 *    the waiting run says "Open Adal Keep to continue";
 *  - a person opens Adal Keep → the rest ends and the window is asked for at once;
 *  - two site-tab rounds at the same time over two connections to one browser → 5 tabs, not 10.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { findChrome, rmTmp } from './helpers/chrome.js'

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-closed-'))
Object.assign(process.env, { ADAL_ROBOTS_DATA: DATA, ADAL_ROBOTS_IN_APP: '1', BRAVE_CDP_URL: 'http://127.0.0.1:1' })
delete process.env.ADAL_NO_BROWSER_START
const C = await import('../src/services/personClosed.js')
const CHROME = findChrome()

test('closed by the person: no browser starts, no run starts — until a person opens Adal Keep', async (t) => {
  t.after(() => { C.personOpens(); fs.rmSync(C.OPEN_FILE(), { force: true }) })
  C.markClosed('the robot window was closed')
  assert.ok(C.closedByPerson())
  // This PC's robot browser: not started (it would have been spawned — the refusal comes first).
  const B = await import('../src/services/browser.js')
  await assert.rejects(B.getBrowser(), e => e.closedByPerson === true && /Open Adal Keep to continue/.test(e.message))
  // A Companion's: adal-companion is never even asked.
  const E = await import('../src/services/robotsEverywhere.js')
  let asked = 0
  await assert.rejects(E.startCompanionBrowser({ url: 'http://127.0.0.1:2/robot', token: 'x'.repeat(20), fetchFn: async () => { asked++; return { ok: true, status: 200 } } }), e => e.closedByPerson)
  assert.equal(asked, 0)
  // A run comes: not claimed; it says why, once.
  const { default: knex } = await import('knex')
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  t.after(() => db.destroy())
  await db.schema.createTable('automation_queue', t => { t.bigIncrements('id'); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status').defaultTo('pending'); t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('updated_at'); t.string('created_at') })
  await db('automation_queue').insert({ id: 5, profile_id: 1, workflow_id: 'musaned_add_candidate', context: '{}', log: '[]' })
  const W = await import('../src/services/worker.js')
  W._setOwnSlotForTest(null); W.setPressedOnly(false)
  assert.equal(await W.claimNextJob(db), null, 'no run starts while closed')
  assert.equal(await W.claimNextJob(db), null)
  const log = JSON.parse((await db('automation_queue').first()).log)
  assert.equal(log.filter(l => /Open Adal Keep (on a PC )?to continue/.test(l.msg)).length, 1, 'said once')
  assert.equal((await db('automation_queue').first()).status, 'pending')
  // Adal Keep's own close (a restart, the self-test) is not the person's.
  C.personOpens(); C.closingByUs(); assert.ok(C.closedByUsLately())
  // A person opens Adal Keep: the rest is over, the window asked for now; the run is taken.
  assert.equal(C.closedByPerson(), null)
  assert.ok(Date.now() - C.openAskedAt() < 5000)
  assert.equal((await W.claimNextJob(db))?.id, 5)
  // Off: as before.
  C.markClosed('x'); process.env.ADAL_CLOSED_REST = '0'
  try { assert.equal(C.closedByPerson(), null) } finally { delete process.env.ADAL_CLOSED_REST }
})

test('two site-tab rounds at the same time, two connections to one browser: 5 tabs, not 10', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const T = await import('../src/services/siteTabs.js')
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); setTimeout(() => r.end(`<body>${q.url}</body>`), 300) })
  await new Promise(r => srv.listen(0, '0.0.0.0', r))
  const port = srv.address().port
  const mk = (key, n) => ({ key, name: key, start: `http://127.0.0.${n}:${port}/`, host: new RegExp(`^127\\.0\\.0\\.${n}$`), out: null })
  const saved = T.STANDING.splice(0, 5, mk('musaned', 2), mk('wafid', 3), mk('mofa', 4), mk('tasheer', 5), mk('lmis', 6))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-two-rounds-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  const b2 = await pp.connect({ browserWSEndpoint: b.wsEndpoint(), defaultViewport: null })
  t.after(async () => { T.STANDING.splice(0, 5, ...saved); b2.disconnect(); await b.close().catch(() => {}); srv.close(); rmTmp(tmp) })
  const before = b.targets().filter(x => x.type() === 'page').length
  await Promise.all([T.ensureSiteTabs(b, { log: () => {} }), T.ensureSiteTabs(b2, { log: () => {} })])
  await new Promise(r => setTimeout(r, 500))
  const urls = b.targets().filter(x => x.type() === 'page').map(x => x.url()).filter(u => /127\.0\.0\.[2-6]/.test(u))
  assert.equal(urls.length, 5, `5 site tabs: ${urls.join(', ')} (${before} before)`)
  for (const n of [2, 3, 4, 5, 6]) assert.equal(urls.filter(u => u.includes(`127.0.0.${n}:`)).length, 1, `one tab on site ${n}`)
})
