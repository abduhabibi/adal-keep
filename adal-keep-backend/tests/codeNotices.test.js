// The 🔑 code notices (codeNotices.js): only the newest code of a site and account shows — the older one leaves the
// tasks list (the toast) and the 🔔 list (the phones) at once; ✕ on either removes both; other accounts untouched.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const R = await import('../src/services/codeRouter.js')
const N = await import('../src/services/codeNotices.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at'); t.text('payload') })
  await db.schema.createTable('notifications', t => { t.increments('id'); t.integer('company_id'); t.string('type'); t.string('title'); t.text('body'); t.string('created_day'); t.string('created_at'); t.string('updated_at') })
  return db
}
const titles = async (db, table) => (await db(table).orderBy('id')).map(r => r.title)

test('a new code: the older one of that site and account gone everywhere; ✕ removes both', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  const told = []
  N._setTellForTest(async (d, gone) => { told.push(gone) })
  const lmisNuzla = { agency: 'A', site: 'lmis', account: 'nuzla' }
  await R.sendToAgency(db, lmisNuzla, '111111')
  await R.sendToAgency(db, { agency: 'A', site: 'lmis', account: 'ZAD' }, '222222')
  await R.sendToAgency(db, { agency: 'A', site: 'tasheer', account: 'nuzla' }, '3333')
  await R.sendToAgency(db, lmisNuzla, '444444')   // a new one for LMIS · nuzla
  const want = ['🔑 LMIS · ZAD · code 222222', '🔑 Tasheer · nuzla · code 3333', '🔑 LMIS · nuzla · code 444444']
  assert.deepEqual(await titles(db, 'tasks'), want, 'the toast feed: the newest of each only')
  assert.deepEqual(await titles(db, 'notifications'), want, 'the 🔔 list (the phones): the same')
  assert.deepEqual(told.at(-1).length, 1, 'the older one told gone (live + push)')
  assert.deepEqual((await N.codeNoticeIds(db)).length, 3)
  // ✕ on the toast: its 🔔 twin goes too.
  const zad = await db('tasks').where('title', want[0]).first()
  assert.deepEqual(await N.removeCodeNotice(db, { taskId: zad.id }), [zad.id])
  // ✕ on the 🔔 list (a phone): its toast row goes too.
  const tas = await db('notifications').where('title', want[1]).first()
  assert.equal((await N.removeCodeNotice(db, { notificationId: tas.id })).length, 1)
  assert.deepEqual(await titles(db, 'tasks'), [want[2]]); assert.deepEqual(await titles(db, 'notifications'), [want[2]])
})

test('off: ADAL_CODE_NOTICE_ONE=0 — every code stays, no 🔔 row (as before)', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  process.env.ADAL_CODE_NOTICE_ONE = '0'
  t.after(() => { delete process.env.ADAL_CODE_NOTICE_ONE })
  await R.sendToAgency(db, { agency: 'A', site: 'lmis', account: 'nuzla' }, '111111')
  await R.sendToAgency(db, { agency: 'A', site: 'lmis', account: 'nuzla' }, '222222')
  assert.equal((await db('tasks')).length, 2); assert.equal((await db('notifications')).length, 0)
})
