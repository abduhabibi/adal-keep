// A chosen girl with no profile: the check makes one from Musaned's own list (name, passport, request number, stage, employer, visa), once,
// matched by passport first; marked "made from Musaned — needs her documents"; no picture in Photo / Full Body Photo; told once.
// Mock Employment Requests data, in-memory database. ADAL_CHOSEN_MAKE_PROFILE=0: not made (the old rule).
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 }, migrations: { directory: new URL('../src/migrations', import.meta.url).pathname } })
await db.migrate.latest()
after(() => db.destroy())
const C = await import('../src/services/musanedContracts.js')
const row = (o) => ({ id: 1, candidateId: 77, orderNumber: '2005000001', visaNumber: '1900000001', candidateName: 'NEW CHOSEN GIRL', passportNumber: 'EP5555555', status: 'EPRO_APPROVAL_PENDING', paymentStatus: 'PAID', createdAt: '2026-11-30T10:00:00', employerFirstNameEn: 'ABDULLAH', employerLastNameEn: 'ALIHMADI', employerIdNumber: '1111702179', careerNameEn: 'Housemaid', ...o })
let rows = [], pictureAsked = 0
const src = {
  gone: () => '',
  api: async (url) => {
    if (/hrpool\/\d+\/photo/.test(url)) { pictureAsked++; return { status: 404 } }
    if (/api\/employment\/\d+/.test(url)) return { status: 200, json: { candidate: { name: 'NEW CHOSEN GIRL', passportNumber: 'EP5555555' } } }
    if (/api\/hrpool\/\d+/.test(url)) return { status: 200, json: {} }
    return { status: 200, json: { content: /page=0/.test(url) ? rows : [] } }
  },
  contract: async (card) => ({ pairs: {}, stages: [], pdfs: [], contract: card.contract_number }),
  pdf: async () => { throw new Error('no PDF in the mock') },
}
const scan = () => C.scanRows(db, src, { log: () => {} })
const tick = () => new Promise(r => setTimeout(r, 50))

test('a chosen girl not in Adal Keep: one profile, from the list, marked, no picture, told once', async () => {
  delete process.env.ADAL_CHOSEN_MAKE_PROFILE
  rows = [row()]
  const r = await scan(); await tick()
  assert.equal(r.added.length, 1)
  const ps = await db('profiles').select('*')
  assert.equal(ps.length, 1)
  const p = ps[0]
  assert.equal(p.full_name, 'NEW CHOSEN GIRL'); assert.equal(p.passport_number, 'EP5555555')
  assert.equal(p.contract_number, '2005000001'); assert.match(p.musaned_stage, /EPRO/i)
  assert.match(p.employer_name || '', /ABDULLAH/); assert.equal(p.visa_number, '1900000001')
  assert.match(p.notes, /Made from Musaned — needs her documents/)
  assert.equal(pictureAsked, 0, 'no picture asked for, so none goes into Photo / Full Body Photo')
  assert.equal((await db('files').count({ c: '*' }).first()).c, 0)
  const n = await db('tasks').where('description', 'like', 'chosen|%').select('title')
  assert.equal(n.length, 1); assert.match(n[0].title, /New chosen girl: NEW CHOSEN GIRL — profile made/)
})

test('the next check: no second profile, no second notice; a new stage is a new notice only', async () => {
  await scan(); await tick()
  assert.equal((await db('profiles').count({ c: '*' }).first()).c, 1)
  assert.equal((await db('tasks').where('description', 'like', 'chosen|%')).length, 1)
  rows = [row({ status: 'VISA_ISSUED' })]
  await scan(); await tick()
  assert.equal((await db('profiles').count({ c: '*' }).first()).c, 1)
  assert.equal((await db('tasks').where('description', 'like', 'chosen|%')).length, 2)
})

test('a girl who has a profile already (found by passport) is updated, never made twice', async () => {
  await db('profiles').insert({ full_name: 'KNOWN GIRL', passport_number: 'EP7777777', status: 'active', created_at: new Date().toISOString() })
  rows = [row({ id: 2, orderNumber: '2005000002', candidateName: 'KNOWN GIRL', passportNumber: 'EP 7777777', candidateId: 78 })]
  const before = (await db('profiles').count({ c: '*' }).first()).c
  await scan(); await tick()
  assert.equal((await db('profiles').count({ c: '*' }).first()).c, before)
})

test('ADAL_CHOSEN_MAKE_PROFILE=0: a girl not here is not made (the old rule)', async () => {
  process.env.ADAL_CHOSEN_MAKE_PROFILE = '0'
  try {
    rows = [row({ id: 3, orderNumber: '2005000003', candidateName: 'ANOTHER ONE', passportNumber: 'EP1212121', candidateId: 79 })]
    const before = (await db('profiles').count({ c: '*' }).first()).c
    const r = await scan()
    assert.equal((await db('profiles').count({ c: '*' }).first()).c, before)
    assert.ok(r.results.some(x => x.state === 'not-added'))
  } finally { delete process.env.ADAL_CHOSEN_MAKE_PROFILE }
})
