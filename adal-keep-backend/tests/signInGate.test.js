import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const G = await import('../src/services/signInGate.js')
const { waitForTick } = await import('../src/services/robotCheck.js')
const { precheck } = await import('../src/services/runPrecheck.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value') })
  return db
}

test('Google\'s "Try again later" is recognised in its own words', () => {
  assert.ok(G.isGoogleBlock('Try again later. Your computer or network may be sending automated queries.'))
  assert.ok(!G.isGoogleBlock('Verification expired. Check the checkbox again.'))
})

test('a block holds the office\'s Musaned sign-ins 45 minutes, through the settings row the PCs copy', async () => {
  G._reset()
  const db = await mkdb()
  assert.equal(await G.googleBlockedUntil(db), 0)
  const until = await G.noteGoogleBlock(db, 'musaned', { pc: 'DESKTOP-1ACAO6S' })
  assert.ok(Math.abs(until - Date.now() - 45 * 60e3) < 5000)
  G._reset()   // another PC: only the copied row
  assert.equal(await G.googleBlockedUntil(db), until)
  assert.equal(await G.googleBlockedUntil(db, 'musaned', until + 1), 0)
  process.env.ADAL_SIGNIN_GATE = '0'
  assert.equal(await G.googleBlockedUntil(db), 0)
  delete process.env.ADAL_SIGNIN_GATE
  await db.destroy()
})

test('one sign-in at a time: on this PC the second waits, and is told another went first', async () => {
  G._reset()
  const order = []
  let release
  const first = G.oneSignIn('musaned', async (w) => { order.push(['a', w]); await new Promise(r => { release = r }); order.push(['a-end']) })
  await new Promise(r => setTimeout(r, 20))
  const second = G.oneSignIn('musaned', async (w) => { order.push(['b', w]) })
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(order, [['a', false]])
  release()
  await Promise.all([first, second])
  assert.deepEqual(order, [['a', false], ['a-end'], ['b', true]])
})

test('one sign-in at a time in the office: another PC\'s hold is waited out, then this PC holds it', async () => {
  G._reset()
  const db = await mkdb()
  await db('settings').insert({ key: 'signin_hold:musaned', value: JSON.stringify({ pc: 'DESKTOP-RPFQ8LN', until: Date.now() + 60e3 }) })
  let waits = 0
  const got = await G.oneSignIn('musaned', async (w) => {
    const h = JSON.parse((await db('settings').where('key', 'signin_hold:musaned').first()).value)
    return { w, pc: h.pc }
  }, { db, pc: 'DESKTOP-1ACAO6S', wait: async () => { waits++; if (waits === 2) await db('settings').where('key', 'signin_hold:musaned').update({ value: JSON.stringify({ pc: 'DESKTOP-RPFQ8LN', until: 0 }) }) } })
  assert.deepEqual(got, { w: true, pc: 'DESKTOP-1ACAO6S' })
  assert.equal(waits, 2)
  const h = JSON.parse((await db('settings').where('key', 'signin_hold:musaned').first()).value)
  assert.equal(h.until, 0, 'its hold is given back')
  await db.destroy()
})

test('the tick wait stops at once when Google says "Try again later" (no retry)', async () => {
  const frame = { url: () => 'https://www.google.com/recaptcha/api2/anchor?k=x', evaluate: async () => 'Try again later. Your computer or network may be sending automated queries.' }
  const page = { frames: () => [frame], evaluate: async () => '', isClosed: () => false, browser: () => ({ connected: true }) }
  let submitted = 0
  await assert.rejects(waitForTick(page, { onForm: async () => true, submit: async () => { submitted++ }, timeoutMs: 3000, pollMs: 20 }), e => e.googleBlocked && e.message === G.BLOCKED_LINE)
  assert.equal(submitted, 0)
})

test('the pre-start check holds a Musaned run during a block, says when; Wafid runs on', async () => {
  process.env.ADAL_RUN_PRECHECK = '1'
  const probes = { lag: async () => 0, cpu: 0.1, freeMB: 2000, girl: { id: 1, full_name: 'Test', passport_number: 'EP1' }, reach: async () => ({ ok: true }), tab: null, googleUntil: Date.now() + 30 * 60e3 }
  const r = await precheck(null, { workflow_id: 'musaned_register', profile_id: 1 }, { pc: 'DESKTOP-1ACAO6S', probes })
  assert.equal(r.ok, false); assert.equal(r.reason, 'google'); assert.match(r.line, /Google is blocking the tick box on this network/)
  const w = await precheck(null, { workflow_id: 'wafid_book', profile_id: 1 }, { pc: 'DESKTOP-1ACAO6S', probes })
  assert.notEqual(w.reason, 'google')
  delete process.env.ADAL_RUN_PRECHECK
})
