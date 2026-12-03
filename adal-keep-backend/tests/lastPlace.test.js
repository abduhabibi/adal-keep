// "Continue where you left off" kept on the PC too (2026-12-02): per person, the newest wins, only Adal Keep's own
// pages, and the window takes the PC's when it is newer than its own (after a restart, another window).
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import express from 'express'
import knex from 'knex'

const mem = new Map()
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }
const { default: router, cleanPlace } = await import('../src/routes/lastPlace.js')
const keeper = await import('../../adal-keep-frontend/src/lib/placeKeeper.js')

let db, srv, base
test.before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  srv = http.createServer(app); await new Promise(r => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}/api`
})
test.after(async () => { srv.closeAllConnections(); await new Promise(r => srv.close(r)); await db.destroy() })
const as = (who) => ({
  get: async (p) => ({ data: await (await fetch(base + p, { headers: { 'x-adal-who': encodeURIComponent(who) } })).json() }),
  post: async (p, body) => ({ data: await (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-adal-who': encodeURIComponent(who) }, body: JSON.stringify(body) })).json() }),
})

test('kept per person on the PC; a window with nothing of its own (a restart) gets it back, scroll and all', async () => {
  const hana = as('Hana'), sara = as('Sara')
  await hana.post('/last-place', { place: { path: '/profiles/12?tab=docs', kind: 'ፕሮፋይል', name: 'TEST GIRL 12', scroll: 840, at: 2000 } })
  await sara.post('/last-place', { place: { path: '/cvs/new', kind: 'ሲቪ', at: 2100 } })
  const back = await keeper.newestPlace(null, hana.get)
  assert.deepEqual([back.path, back.name, back.scroll], ['/profiles/12?tab=docs', 'TEST GIRL 12', 840])
  assert.equal((await keeper.newestPlace(null, sara.get)).path, '/cvs/new')
  // Since 2026-12-03 the PC's comes first (tests/lastPlaceRestart.test.js); with that off (adal-off continuepc):
  // the window's own newer one wins; an older one is replaced by the PC's.
  assert.equal((await keeper.newestPlace({ path: '/tasks', at: 3000 }, hana.get)).path, '/profiles/12?tab=docs')
  mem.set('adal-off', 'continuepc')
  assert.equal((await keeper.newestPlace({ path: '/tasks', at: 3000 }, hana.get)).path, '/tasks')
  assert.equal((await keeper.newestPlace({ path: '/tasks', at: 1000 }, hana.get)).path, '/profiles/12?tab=docs')
  mem.delete('adal-off')
  // An older one sent later (another window) never replaces the newer one on the PC.
  await hana.post('/last-place', { place: { path: '/chat', at: 1500 } })
  assert.equal((await keeper.newestPlace(null, hana.get)).path, '/profiles/12?tab=docs')
})

test('only a page of Adal Keep, never another address', () => {
  for (const bad of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', '/a b', '', null]) assert.equal(cleanPlace({ path: bad }), null, String(bad))
  assert.equal(cleanPlace({ path: '/profiles/3' }).path, '/profiles/3')
})

test('off: ADAL_LAST_PLACE=0 on the PC and adal-off "placekeeper" in the window — only the window, as before', async () => {
  process.env.ADAL_LAST_PLACE = '0'
  try { assert.equal((await as('Hana').get('/last-place')).data.place, null) } finally { delete process.env.ADAL_LAST_PLACE }
  mem.set('adal-off', 'placekeeper')
  const own = { path: '/tasks', at: 1 }
  assert.equal(await keeper.newestPlace(own, as('Hana').get), own)
  mem.delete('adal-off')
})
