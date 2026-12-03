// Search everything from one box (the owner, 2026-12-03, #37): girls by name, passport, labour ID or phone;
// WhatsApp agents by name or number; the offices that chose girls; brokers; employees. Off → 404.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
const { searchAll } = await import('../src/services/searchAll.js')

let db
before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('passport_number'); t.string('labor_id'); t.string('national_id'); t.string('phone_number'); t.string('musaned_pro') })
  await db.schema.createTable('whatsapp_agents', t => { t.increments('id'); t.string('name'); t.string('chat_id'); t.integer('active') })
  await db.schema.createTable('brokers', t => { t.increments('id'); t.string('name') })
  await db.schema.createTable('users', t => { t.increments('id'); t.string('name') })
  await db('profiles').insert([
    { full_name: 'Amina Ali', passport_number: 'EP1234567', labor_id: 'LB-778899', phone_number: '0911223344', musaned_pro: 'Al Riyadh Office' },
    { full_name: 'Sara 100% sure', passport_number: 'EQ7654321', musaned_pro: 'Al Riyadh Office' },
    { full_name: 'Hiwot', passport_number: 'EP5555555', musaned_pro: 'Jeddah Star' },
  ])
  await db('whatsapp_agents').insert([{ name: 'Riyadh Agent', chat_id: '966501112233@c.us', active: 1 }])
  await db('brokers').insert([{ name: 'Kedir Amin' }]); await db('users').insert([{ name: 'Aminat (office)' }])
})
after(() => db.destroy())

test('one word finds girls, agents, offices, brokers and employees', async () => {
  const r = await searchAll(db, 'amin')
  assert.deepEqual(r.girls.map(g => g.full_name), ['Amina Ali'])
  assert.deepEqual(r.brokers.map(b => b.name), ['Kedir Amin'])
  assert.deepEqual(r.employees.map(e => e.name), ['Aminat (office)'])
  const o = await searchAll(db, 'riyadh')
  assert.deepEqual(o.offices, [{ name: 'Al Riyadh Office', girls: 2 }])
  assert.deepEqual(o.agents, [{ id: 1, name: 'Riyadh Agent', number: '966501112233', active: true }])
})
test('passport, labour ID, phone digits, agent number; % is plain text; too short finds nothing', async () => {
  assert.deepEqual((await searchAll(db, 'ep1234')).girls.map(g => g.id), [1])
  assert.deepEqual((await searchAll(db, '778899')).girls.map(g => g.id), [1])
  assert.deepEqual((await searchAll(db, '0911 223')).girls.map(g => g.id), [1])
  assert.equal((await searchAll(db, '50111')).agents.length, 1)
  assert.deepEqual((await searchAll(db, '100%')).girls.map(g => g.id), [2])
  assert.deepEqual((await searchAll(db, '%')).girls, [])
  assert.equal((await searchAll(db, 'zz-nobody')).girls.length, 0)
})
test('off (ADAL_SEARCH_ALL=0): 404', async () => {
  process.env.ADAL_SEARCH_ALL = '0'
  try { await assert.rejects(searchAll(db, 'amin'), e => e.status === 404) } finally { delete process.env.ADAL_SEARCH_ALL }
})
