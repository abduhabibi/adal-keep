// Sign out when nobody is at the PC (2026-12-03): the minutes setting (the window signs out, components/IdleSignOut.jsx).
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'http'
import knex from 'knex'

test('never by default (the owner, 2026-12-03: signed in until Logout); set by who may change settings; 0 = never; bad values refused; off switch', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
  const { default: router, idleMinutes } = await import('../src/routes/idleSignOut.js')
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  const server = http.createServer(app).listen(0); const u = `http://127.0.0.1:${server.address().port}/api/idle-signout`
  const put = (minutes) => fetch(u, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ minutes }) })
  try {
    assert.equal((await (await fetch(u)).json()).minutes, 0)
    assert.equal((await (await put(15)).json()).minutes, 15)   // this PC itself (no browser): may
    assert.equal(await idleMinutes(db), 15)
    assert.equal((await put(-1)).status, 400); assert.equal((await put(5000)).status, 400)
    assert.equal((await (await put(0)).json()).minutes, 0)
    process.env.ADAL_IDLE_SIGNOUT = '0'
    await put(20); assert.equal(await idleMinutes(db), 0)
  } finally { delete process.env.ADAL_IDLE_SIGNOUT; server.close(); await db.destroy() }
})
