// Who changed or deleted what (2026-12-02): one row per change that went through; field names only, never values.
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'http'
import knex from 'knex'
import { auditMiddleware, listAudit, labelOf, fieldsOf, profileOf, auditOn } from '../src/services/auditLog.js'

test('labels, field names (secrets marked, no values), her profile', () => {
  assert.equal(labelOf('DELETE', '/api/profiles/42'), 'deleted profile 42')
  assert.equal(labelOf('PUT', '/api/profiles/7/fields'), 'changed fields of profile 7')
  assert.deepEqual(fieldsOf({ full_name: 'A', password: 'x', otp_code: '1' }), ['full_name', 'password (hidden)', 'otp_code (hidden)'])
  assert.equal(profileOf('/api/files/upload', { profile_id: 9 }), 9)
  assert.equal(auditOn({ ADAL_AUDIT_LOG: '0' }), false)
})

test('a change that went through is recorded once, a refused one and a look are not; values never kept', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('users', t => { t.increments('id'); t.string('full_name') })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name') })
  await db.schema.createTable('settings', t => { t.string('key'); t.string('value') })
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api', auditMiddleware)
  app.put('/api/profiles/:id', (req, res) => res.json({ ok: true }))
  app.delete('/api/profiles/:id', (req, res) => res.status(403).json({ error: 'no' }))
  app.get('/api/profiles/:id', (req, res) => res.json({}))
  app.post('/api/sync/push', (req, res) => res.json({}))
  const server = http.createServer(app).listen(0); const u = `http://127.0.0.1:${server.address().port}/api`
  try {
    await fetch(`${u}/profiles/5`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ religion: 'Muslim', password: 'secret123' }) })
    await fetch(`${u}/profiles/5`, { method: 'DELETE' })
    await fetch(`${u}/profiles/5`)
    await fetch(`${u}/sync/push`, { method: 'POST' })
    await new Promise(r => setTimeout(r, 300))
    const { rows } = await listAudit(db)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].profile_id, 5); assert.equal(rows[0].what, 'changed profile 5'); assert.equal(rows[0].action, 'changed')
    assert.deepEqual(rows[0].fields, ['religion', 'password (hidden)'])
    assert.ok(!JSON.stringify(rows).includes('secret123'))
    assert.equal(rows[0].via, 'this PC')
    // The one table: "Erase her data" (services/audit.js) shows in the same list, by her profile too.
    const { record } = await import('../src/services/audit.js')
    await record(db, { get: () => '', headers: {} }, { action: 'erased', id: 5, name: 'Amina', detail: 'erased on request' })
    const hers = (await listAudit(db, { profile_id: 5 })).rows
    assert.deepEqual(hers.map(r => r.action), ['erased', 'changed'])
    assert.match(hers[0].what, /^erased Amina/); assert.equal(hers[0].method, 'DELETE')
  } finally { server.close(); await db.destroy() }
})
