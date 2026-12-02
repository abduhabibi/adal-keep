/**
 * agencyDetails.test.js — the owner's name and the phones can be changed after the first start; the agency's name
 * cannot; at least one phone stays; ADAL_AGENCY_DETAILS=0 puts it back as before.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import express from 'express'
const router = (await import('../src/routes/agencyDetails.js')).default

async function setup() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.raw('create table companies (id integer primary key, name text, owner_name text, phone1 text, phone2 text, phone3 text)')
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  const srv = await new Promise(ok => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
  const call = async (method, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/agency-details`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  return { db, call, close: async () => { await new Promise(ok => srv.close(ok)); await db.destroy() } }
}

test('phones and owner change; the name does not; one phone stays', async () => {
  const t = await setup()
  try {
    assert.equal((await t.call('GET')).body.exists, false)
    assert.equal((await t.call('PUT', { phone1: '1' })).status, 400)
    await t.db('companies').insert({ name: 'Nuzla', phone1: '0911' })
    assert.equal((await t.call('PUT', { name: 'Other', owner_name: ' Amina ', phone2: '0922' })).status, 200)
    const g = (await t.call('GET')).body
    assert.deepEqual([g.name, g.owner_name, g.phone1, g.phone2], ['Nuzla', 'Amina', '0911', '0922'])
    assert.equal((await t.call('PUT', { phone1: '', phone2: '' })).status, 400)
    assert.equal((await t.call('PUT', { phone1: '' })).status, 200)
    assert.equal((await t.db('companies').first()).phone1, null)
  } finally { await t.close() }
})

test('ADAL_AGENCY_DETAILS=0: nothing shown, nothing changed', async () => {
  const t = await setup()
  process.env.ADAL_AGENCY_DETAILS = '0'
  try {
    await t.db('companies').insert({ name: 'Nuzla', phone1: '0911' })
    assert.deepEqual((await t.call('GET')).body, { on: false })
    assert.equal((await t.call('PUT', { phone1: '1' })).status, 404)
    assert.equal((await t.db('companies').first()).phone1, '0911')
  } finally { delete process.env.ADAL_AGENCY_DETAILS; await t.close() }
})
