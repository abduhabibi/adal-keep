import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const R = await import('../src/services/codeRouter.js')
const S = await import('../src/services/smsCodes.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value') })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at'); t.text('payload') })
  return db
}

test('the site of a text, and its code', () => {
  assert.equal(R.siteOfText('LMIS', 'Your code is 482913'), 'lmis')
  assert.equal(R.siteOfText('+9665000', 'Musaned verification code: 1234'), 'musaned')
  assert.equal(R.siteOfText('Tasheer', ''), 'tasheer')
  assert.equal(R.siteOfText('', 'hello'), '')
  assert.equal(R.codeOfText('Your LMIS code is 482913. Valid 5 min'), '482913')
})

test('two agencies at once: each code goes to its own agency only', async () => {
  R._reset()
  const now = Date.now()
  await R.requestCode(null, { agency: 'A', account: 'nuzla', site: 'lmis', run: 1, now: now - 60e3 })
  await R.requestCode(null, { agency: 'B', account: 'ZAD', site: 'lmis', run: 2, now: now - 30e3 })
  const shown = []
  const deliver = (agency, line) => { shown.push([agency, line]); return true }
  const a = await R.routeText(null, { from: 'LMIS', text: 'code 111111', agency: 'A' }, { now })
  assert.equal(a.to, 'request'); await R.sendToAgency(null, a.request, a.code, { deliver })
  const b = await R.routeText(null, { from: 'LMIS', text: 'code 222222', agency: 'B' }, { now })
  assert.equal(b.to, 'request'); await R.sendToAgency(null, b.request, b.code, { deliver })
  assert.deepEqual(shown, [['A', 'LMIS · nuzla · code 111111'], ['B', 'LMIS · ZAD · code 222222']])
  // A request of another agency is never shown here.
  assert.equal(await R.sendToAgency(null, { agency: 'B', site: 'lmis', account: 'ZAD' }, '9999', { ownAgency: 'A' }), false)
})

test('two sites at once: each text goes to its site\'s sign-in', async () => {
  R._reset()
  const now = Date.now()
  await R.requestCode(null, { account: 'nuzla', site: 'lmis', now: now - 20e3 })
  await R.requestCode(null, { account: 'Zad', site: 'tasheer', now: now - 10e3 })
  const t = await R.routeText(null, { from: 'Tasheer', text: 'OTP 5555' }, { now })
  const l = await R.routeText(null, { from: 'LMIS', text: 'OTP 6666' }, { now })
  assert.equal(t.request.account, 'Zad'); assert.equal(t.request.site, 'tasheer')
  assert.equal(l.request.account, 'nuzla'); assert.equal(l.request.site, 'lmis')
  assert.equal((await R.waiting(null)).length, 0)
})

test('two of the same site waiting: never guessed; the next sign-in is held while one waits', async () => {
  R._reset()
  const now = Date.now()
  const k1 = await R.requestCode(null, { account: 'nuzla', site: 'lmis', now: now - 20e3 })
  assert.equal(await R.siteBusy(null, 'lmis'), true)
  assert.equal(await R.siteBusy(null, 'lmis', k1), false)
  await R.requestCode(null, { account: 'ZAD', site: 'lmis', now: now - 10e3 })
  const r = await R.routeText(null, { from: 'LMIS', text: '123456' }, { now })
  assert.equal(r.to, 'loose'); assert.match(r.why, /not guessed/)
  // The masked number the site showed tells them apart.
  R._reset()
  await R.requestCode(null, { account: 'nuzla', site: 'lmis', masked: '+2519****0111', now: now - 20e3 })
  await R.requestCode(null, { account: 'ZAD', site: 'lmis', masked: '+2519****0222', now: now - 10e3 })
  const m = await R.routeText(null, { from: 'LMIS', text: '123456', phone: '0911000222' }, { now })
  assert.equal(m.request.account, 'ZAD')
})

test('a late text (no sign-in waits any more) is kept 10 minutes as "code with no waiting sign-in", sent to nobody', async () => {
  R._reset()
  const now = Date.now()
  await R.requestCode(null, { account: 'nuzla', site: 'lmis', now: now - 11 * 60e3 })   // past the 10-minute window
  const r = await R.routeText(null, { from: 'LMIS', text: 'code 777777' }, { now })
  assert.equal(r.to, 'loose')
  const l = R.looseCodes(now)
  assert.equal(l.length, 1); assert.equal(l[0].code, '777777'); assert.equal(l[0].label, 'code with no waiting sign-in')
  assert.equal(R.looseCodes(now + 11 * 60e3).length, 0)
})

test('through the PC: the request is a settings row the robots\' program writes; the code becomes the agency\'s notice and is never typed', async () => {
  R._reset()
  const db = await mkdb()
  let typed = 0
  const page = { url: () => 'https://lmis.gov.et/auth', evaluate: async () => true, type: async () => { typed++ }, $: async () => ({ type: async () => { typed++ } }) }
  S._setBrowsersForTest(async () => [{ name: 'this PC', browser: { pages: async () => [page] } }], async () => ({ name: 'nuzla' }))
  const key = await R.requestCode(db, { account: 'nuzla', site: 'lmis', run: 42 })
  assert.ok(await db('settings').where('key', key).first())
  const out = S.addSmsCode({ code: '482913', from: 'LMIS', account: 'nuzla · 0911000111' }, { db })
  assert.equal(out.to, 'router')
  await S.settled()
  const task = await db('tasks').first()
  assert.equal(task.title, '🔑 LMIS · nuzla · code 482913')
  assert.match(task.description, /^chosen\|0\|CODE lmis /, 'in the notice feed every PC\'s window and phone reads')
  assert.equal(typed, 0, 'no robot typed the code')
  assert.equal(await db('settings').where('key', key).first(), undefined, 'the request is given back')
  assert.deepEqual(S.listSmsCodes(), [])
  await db.destroy()
})

test('off: ADAL_CODE_ROUTER=0 — as before', () => {
  process.env.ADAL_CODE_ROUTER = '0'
  assert.equal(R.routerOn(), false)
  delete process.env.ADAL_CODE_ROUTER
})
