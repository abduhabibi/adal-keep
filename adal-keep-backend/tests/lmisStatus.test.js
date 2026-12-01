/**
 * lmisStatus.test.js — each girl's LMIS status from LMIS's own list (services/lmisStatus.js): the rows of any answer
 * shape, the list call told apart from the others, its pages, a girl matched by Labour ID or passport, her first
 * stage written silently, a change told once. (The whole learn-then-read run in a signed-in tab was tried on a mock
 * LMIS over https in a real Chrome: 130 rows over 2 pages, 2 girls, 1 notice for the 1 change.)
 */
import test from 'node:test'
import assert from 'node:assert/strict'

test('rows, the list call, its pages', async () => {
  const L = await import('../src/services/lmisStatus.js')
  assert.deepEqual(L.rowOf({ labourId: 'EF12345678', passport: { number: 'EP1234567' }, status: { name: 'Placed', id: 4 } }), { passport: 'EP1234567', labourId: 'EF12345678', status: 'Placed' })
  assert.equal(L.rowOf({ passportNo: 'EP1234567', stage: 'Contract Approved' }).status, 'Contract Approved')
  const body = { data: { items: [{ labourId: 'EF12345678', status: 'Placed' }, { labourId: 'EF12345679', status: 'Placed' }] }, menu: [{ title: 'x' }] }
  assert.equal(L.listScore(body), 2)
  assert.equal(L.listScore({ menu: [{ title: 'Home' }] }), 0)
  assert.equal(L.pagesOf('https://lmis.gov.et/api/l?page=0&size=10').length, 20)
  assert.match(L.pagesOf('https://lmis.gov.et/api/l?page=0&size=10')[1], /page=1&size=100/)
  assert.equal(L.pagesOf('https://lmis.gov.et/api/l').length, 1)
  assert.deepEqual(L.shapeOf({ a: [{ labourId: 'EF1' }] }), { a: { list: 1, of: { labourId: 'string' } } })
})

test('a girl matched, her first stage silent, a change told once', async () => {
  const L = await import('../src/services/lmisStatus.js')
  const knex = (await import('knex')).default
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('first_name'); t.string('last_name'); t.string('passport_number'); t.string('labor_id'); t.string('lmis_stage'); t.string('lmis_stage_at'); t.string('updated_at') })
  await db('profiles').insert([{ id: 1, full_name: 'A', labor_id: 'EF10000000' }, { id: 2, full_name: 'B', passport_number: 'EX100005' }])
  const told = []
  const announce = async (p, st) => { told.push(`${p.full_name} ${st}`) }
  let r = await L.saveStages(db, [{ labourId: 'EF10000000', passport: '', status: 'Contract Approved' }, { labourId: '', passport: 'EX100005', status: 'Placed' }, { labourId: 'EF99999999', passport: '', status: 'Placed' }], { announce })
  assert.deepEqual([r.matched, r.changed, told.length], [2, 2, 0])
  r = await L.saveStages(db, [{ labourId: 'EF10000000', passport: '', status: 'Ticket Issued' }, { labourId: '', passport: 'EX100005', status: 'Placed' }], { announce })
  assert.deepEqual([r.matched, r.changed], [2, 1])
  assert.deepEqual(told, ['A LMIS: Ticket Issued'])
  assert.equal((await db('profiles').where('id', 1).first()).lmis_stage, 'Ticket Issued')
  await db.destroy()
})
