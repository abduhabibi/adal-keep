// Continue remembers yesterday (2026-12-03, the owner: "the dashboard Continue should remember what I was on yesterday
// before I close Adal Keep or the PC"): the place is kept on the PC per signed-in employee (her signed key, not the
// name the window sends), survives the PC's server and database being closed and opened again with the window's
// storage wiped, is sent at once when the window closes, carries the page's tab and step, and a window whose clock is
// ahead no longer keeps every later place out. Off: ADAL_LAST_PLACE_STAFF=0 / adal-off "continuepc".
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import express from 'express'
import knex from 'knex'
import { signToken } from '../src/services/tenancy.js'

const mem = new Map(), sess = new Map(), on = {}
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), clear: () => mem.clear() }
globalThis.sessionStorage = { getItem: k => sess.has(k) ? sess.get(k) : null, setItem: (k, v) => sess.set(k, String(v)), removeItem: k => sess.delete(k) }
globalThis.window = { addEventListener: (e, f) => { on[e] = f }, location: { pathname: '/', search: '' }, scrollY: 0 }
globalThis.document = { addEventListener: (e, f) => { on[e] = f }, visibilityState: 'visible', querySelector: () => null, documentElement: { scrollHeight: 0 } }
const { default: router } = await import('../src/routes/lastPlace.js')
const keeper = await import('../../adal-keep-frontend/src/lib/placeKeeper.js')
const places = await import('../../adal-keep-frontend/src/lib/lastPlace.js')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-continue-'))
const file = path.join(dir, 'data.sqlite')
let db, srv, base
async function startPC() {
  db = knex({ client: 'sqlite3', connection: { filename: file }, useNullAsDefault: true })
  if (!(await db.schema.hasTable('settings'))) {
    await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
    await db.schema.createTable('users', t => { t.increments('id'); t.string('name') })
    await db('users').insert([{ id: 1, name: 'Hana' }, { id: 2, name: 'Hana' }, { id: 3, name: 'Sara' }])   // (two named Hana)
  }
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  srv = http.createServer(app); await new Promise(r => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}/api`
}
async function stopPC() { srv.closeAllConnections(); await new Promise(r => srv.close(r)); await db.destroy() }
test.after(async () => { await stopPC().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }) })

// A window of this PC with employee `id` signed in (her signed key). `name`: the X-Adal-Who it sends ('' = its storage wiped).
const sent = []
const as = (id, name = '') => {
  const h = { 'user-agent': 'Mozilla/5.0 AdalBrowser', ...(id ? { 'x-adal-staff': signToken({ staff: id }) } : {}), ...(name ? { 'x-adal-who': encodeURIComponent(name) } : {}) }
  return {
    get: async (p) => ({ data: await (await fetch(base + p, { headers: h })).json() }),
    post: async (p, body, opts) => { sent.push(opts); return { data: await (await fetch(base + p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() } },
  }
}

test('restart: kept per signed-in employee on the PC, back after the server and database are opened again and the window storage is wiped', async () => {
  await startPC()
  const hana = as(1, 'Hana'), otherHana = as(2, 'Hana'), sara = as(3, 'Sara')
  await hana.post('/last-place', { place: { path: '/profiles/12?doc=passport', kind: 'ፕሮፋይል', name: 'TEST GIRL 12', scroll: 840, at: Date.now() - 1000 } })
  await otherHana.post('/last-place', { place: { path: '/cvs/new', kind: 'ሲቪ', at: Date.now() - 500 } })
  await sara.post('/last-place', { place: { path: '/profiles', kind: 'ፕሮፋይሎች', at: Date.now(), view: { 'adal-list-phase': 'medical', 'adal-list-step': 'wafid', 'evil-key': 'x' } } })
  await stopPC()

  // The next day: the PC restarted, a new window with nothing of its own (no name either), each employee signs in.
  mem.clear(); sess.clear()
  await startPC()
  const back = await keeper.newestPlace(null, as(1).get)
  assert.deepEqual([back.path, back.name, back.scroll], ['/profiles/12?doc=passport', 'TEST GIRL 12', 840])
  assert.equal((await keeper.newestPlace(null, as(2).get)).path, '/cvs/new', 'the other Hana: her own')
  const s = await keeper.newestPlace(null, as(3).get)
  assert.deepEqual(s.view, { 'adal-list-phase': 'medical', 'adal-list-step': 'wafid' }, 'her tab and step, only adal- keys')
  // The window's own (another employee's, on a shared PC) never wins over hers on the PC.
  assert.equal((await keeper.newestPlace({ path: '/chat', at: Date.now() + 10_000 }, as(1).get)).path, '/profiles/12?doc=passport')
  // Continue: the page's view is put back where the page reads it, the scroll kept for it.
  keeper.goingTo(s)
  assert.equal(mem.get('adal-list-phase'), 'medical'); assert.equal(mem.get('adal-list-step'), 'wafid'); assert.equal(mem.get('evil-key'), undefined)
})

test('what was kept under her name before is still found; a window clock ahead no longer keeps later places out', async () => {
  await db('settings').insert({ key: 'last_place:yonas', value: JSON.stringify({ path: '/tasks', at: 5 }) })
  await db('users').insert({ id: 4, name: 'Yonas' })
  assert.equal((await keeper.newestPlace(null, as(4, 'Yonas').get)).path, '/tasks')
  await as(4, 'Yonas').post('/last-place', { place: { path: '/chat', at: Date.now() + 86_400_000 } })   // (a day ahead)
  await as(4, 'Yonas').post('/last-place', { place: { path: '/brokers/3', at: Date.now() } })
  assert.equal((await keeper.newestPlace(null, as(4).get)).path, '/brokers/3')
})

test('every move is sent soon, the dashboard waits for it, and closing the window sends it at once', async () => {
  const hana = as(1)
  keeper.keepOnPC({ path: '/profiles/77', kind: 'ፕሮፋይል', at: Date.now() }, hana.post)
  assert.equal((await keeper.newestPlace(null, hana.get)).path, '/profiles/77', 'the dashboard asked right after: not lost')
  sent.length = 0
  keeper.keepOnPC({ path: '/profiles/78', kind: 'ፕሮፋይል', at: Date.now() }, hana.post)
  on.pagehide()                                   // the window closed before the 0.8 s
  await keeper.sendPlaceNow()
  assert.deepEqual(sent[0], { adapter: 'fetch', fetchOptions: { keepalive: true } })
  await new Promise(r => setTimeout(r, 100))
  assert.equal((await keeper.newestPlace(null, hana.get)).path, '/profiles/78')
})

test('a page tells its view; it goes with the place on the PC', async () => {
  const hana = as(1)
  places.placePoster(hana.post)
  window.location.pathname = '/profiles'
  places.keepView({ 'adal-list-phase': 'cv', 'adal-list-step': 'selected' })   // (the page's effect comes first)
  places.rememberPlace('/profiles')
  places.keepView({ 'adal-list-step': 'medical' })
  await keeper.sendPlaceNow()
  const p = await keeper.newestPlace(null, hana.get)
  assert.deepEqual([p.path, p.view], ['/profiles', { 'adal-list-phase': 'cv', 'adal-list-step': 'medical' }])
})

test('off: ADAL_LAST_PLACE_STAFF=0 keeps it by name as before; adal-off "continuepc" lets the newer by the window\'s clock win', async () => {
  process.env.ADAL_LAST_PLACE_STAFF = '0'
  try {
    await as(1, 'Hana').post('/last-place', { place: { path: '/trash', at: Date.now() } })
    assert.equal((await as(2, 'Hana').get('/last-place')).data.place.path, '/trash', 'by name: both Hanas')
  } finally { delete process.env.ADAL_LAST_PLACE_STAFF }
  mem.set('adal-off', 'continuepc')
  try {
    assert.equal(keeper.continuePcOn(), false)
    assert.equal((await keeper.newestPlace({ path: '/chat', at: Date.now() + 10_000 }, as(1).get)).path, '/chat')
  } finally { mem.delete('adal-off') }
})
