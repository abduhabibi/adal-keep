// A Companion restarted with a new key while its own-copy server and Adal Robots kept the old one (DESKTOP-10RD4GN,
// 2026-12-03): the robots read the key again from adal-companion's file and the robot browser opens; still refused —
// said plainly once (🔔 + an error line for Admin's report), not a silent loop.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import knex from 'knex'

const E = await import('../src/services/robotsEverywhere.js')

test('an old key heals from the file; a refusal after that is said once', async (t) => {
  let key = 'NEWKEY' + 'x'.repeat(26), asked = []
  const srv = http.createServer((q, r) => { asked.push(q.headers['x-adal-robot']); if (q.headers['x-adal-robot'] !== key) { r.statusCode = 404; return r.end('not found') } r.end('{"webSocketDebuggerUrl":"ws://x"}') })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-token-'))
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('notifications', x => { x.increments('id'); x.integer('company_id'); x.string('type'); x.string('title'); x.text('body'); x.string('created_day'); x.string('created_at'); x.string('updated_at') })
  t.after(() => { srv.close(); db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
  const url = `http://127.0.0.1:${srv.address().port}/robot`
  Object.assign(process.env, { ADAL_ROBOT_TOKEN: 'OLDKEY' + 'y'.repeat(26), ADAL_ROBOT_TOKEN_FILE: path.join(dir, 'robot-token'), ADAL_PC_NAME: 'DESKTOP-10RD4GN' })
  t.after(() => { for (const k of ['ADAL_ROBOT_TOKEN', 'ADAL_ROBOT_TOKEN_FILE', 'ADAL_PC_NAME']) delete process.env[k] })
  E.setNoticeDb(db)

  // The server started with the old key; adal-companion's file has the new one: it heals at once.
  fs.writeFileSync(process.env.ADAL_ROBOT_TOKEN_FILE, key)
  assert.equal(await E.startCompanionBrowser({ url, token: process.env.ADAL_ROBOT_TOKEN }), true)
  assert.deepEqual(asked.slice(-2), [process.env.ADAL_ROBOT_TOKEN, key], 'the old key refused, the file\'s taken, asked again')
  assert.equal(await E.startCompanionBrowser({ url }), true, 'from then on the file\'s key first')

  // adal-companion's key changes again and the file is not there: refused — said once, plainly, not looped.
  key = 'OTHERKEY' + 'z'.repeat(24); fs.rmSync(process.env.ADAL_ROBOT_TOKEN_FILE)
  await assert.rejects(E.startCompanionBrowser({ url }), /did not start \(404\)/)
  await assert.rejects(E.startCompanionBrowser({ url }), /did not start \(404\)/)
  const notes = await db('notifications')
  assert.equal(notes.length, 1, 'said once (not every few seconds)')
  assert.equal(notes[0].title, 'Robot window could not open on DESKTOP-10RD4GN — restart Adal Keep')
})

test('off: ADAL_ROBOT_TOKEN_FILE_READ=0 — the start\'s key only', () => {
  process.env.ADAL_ROBOT_TOKEN = 'ENVKEY' + 'e'.repeat(20); process.env.ADAL_ROBOT_TOKEN_FILE_READ = '0'
  assert.equal(E.robotTokenNow(), process.env.ADAL_ROBOT_TOKEN)
  delete process.env.ADAL_ROBOT_TOKEN; delete process.env.ADAL_ROBOT_TOKEN_FILE_READ
})
