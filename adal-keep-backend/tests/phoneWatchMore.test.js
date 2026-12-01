// Every edit reaches the phone: her WhatsApp sends, her day-by-day record and her notes
// send her pages online with the next round, not only with the 30-minute sweep (2026-12-01).
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

process.env.SUPABASE_URL = ''
process.env.SUPABASE_ANON_KEY = ''
const { changedProfiles, PROFILE_TABLES } = await import('../src/services/cloudSync.js')

test('a send, a day and a note mark her profile changed', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('updated_at') })
  for (const name of ['whatsapp_sends', 'profile_days', 'notes']) {
    await db.schema.createTable(name, t => { t.increments('id'); t.integer('profile_id'); t.string('updated_at') })
  }
  const old = '2026-01-01 00:00:00', now = new Date().toISOString().replace('T', ' ').slice(0, 19)
  await db('profiles').insert([1, 2, 3, 4].map(id => ({ id, updated_at: old })))
  await db('whatsapp_sends').insert({ profile_id: 1, updated_at: now })
  await db('profile_days').insert({ profile_id: 2, updated_at: now })
  await db('notes').insert([{ profile_id: 3, updated_at: now }, { profile_id: null, updated_at: now }, { profile_id: 4, updated_at: old }])
  const ids = await changedProfiles(db, new Date(Date.now() - 60000))
  assert.deepEqual(ids.sort(), [1, 2, 3])
  await db.destroy()
})

test('the notes page goes online; off: ADAL_PHONE_WATCH_MORE=0', async () => {
  assert.ok(PROFILE_TABLES.includes('notes'))
  const { execFileSync } = await import('node:child_process')
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    "const m = await import('./src/services/cloudSync.js'); console.log(m.PROFILE_TABLES.join(','))"],
    { env: { ...process.env, ADAL_PHONE_WATCH_MORE: '0' }, encoding: 'utf8' })
  assert.ok(!out.includes('notes') && !out.includes('whatsapp_sends'))
})
