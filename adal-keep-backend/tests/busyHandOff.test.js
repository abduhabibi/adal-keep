// Two PCs: a busy main PC (DESKTOP-1ACAO6S at 100 %) and an idle Companion whose robots are up (Yusra's PC). A run the
// main PC is too busy to start goes AT ONCE to Yusra's PC, said in plain words; the main PC then never takes it
// (pressedElsewhere) and her robots do (pressedHereTags). Nobody idle: it waits on the main PC as before.
// Also: the Companion's view of the main PC — slow copying but answering health is not "away", and back from away only
// after 30 s of answers (no flapping).
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const W = await import('../src/services/worker.js')
const RB = await import('../src/services/remoteBrowsers.js')
const E = await import('../src/services/robotsEverywhere.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('automation_queue', t => { t.bigInteger('id').primary(); t.integer('profile_id'); t.string('workflow_id'); t.string('status'); t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('updated_at') })
  await db.schema.createTable('profiles', t => { t.integer('id'); t.string('full_name') })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at'); t.text('payload') })
  return db
}
const announce = (id, name, body) => RB.registerDevice({ id, name }, '192.168.1.15', { token: 't'.repeat(20), name, port: 47810, ...body })

test('busy main PC → the run goes at once to the idle PC with its robots up; said plainly; never taken back', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  await db('profiles').insert({ id: 7, full_name: 'SHEMETE SUNKE' })
  await db('automation_queue').insert({ id: 1796288013707002, profile_id: 7, workflow_id: 'musaned_add_candidate', status: 'running', context: JSON.stringify({ on_device: 'x' }), log: '[]', started_at: new Date().toISOString() })
  // Nobody idle yet: a PC with no robots, a busy one, one updating.
  announce('a', 'DESKTOP-NOROBOTS', { robots: false, cores: 16, load: 2 })
  announce('b', 'DESKTOP-BUSY', { robots: true, cores: 16, load: 95 })
  announce('c', 'DESKTOP-UPDATING', { robots: true, cores: 16, load: 1, updating: true })
  const job = await db('automation_queue').first()
  assert.equal(await W.busyHandOff(db, job, 'cpu', { me: 'DESKTOP-1ACAO6S' }), '', 'nobody idle: it waits here')
  // Yusra's PC: 8 threads, idle, robots up; a weaker idle one too.
  announce('y', 'DESKTOP-10RD4GN', { robots: true, cores: 8, free_gb: 10, load: 3 })
  announce('w', 'DESKTOP-WEAK', { robots: true, cores: 2, free_gb: 1, load: 5 })
  const line = await W.busyHandOff(db, job, 'cpu', { me: 'DESKTOP-1ACAO6S' })
  assert.equal(line, 'Running on DESKTOP-10RD4GN, DESKTOP-1ACAO6S is too busy (processor)')
  const row = await db('automation_queue').first()
  assert.equal(row.status, 'pending'); assert.equal(row.pause_reason, 'Pressed on DESKTOP-10RD4GN')
  assert.match(JSON.parse(row.log).at(-1).msg, /Running on DESKTOP-10RD4GN/)
  assert.equal((await db('tasks').first()).title, '➡️ SHEMETE SUNKE: Running on DESKTOP-10RD4GN, DESKTOP-1ACAO6S is too busy (processor)')
  // The main PC never takes it back; her robots take it.
  process.env.ADAL_PC_NAME = 'DESKTOP-1ACAO6S'
  assert.equal(W.pressedElsewhere(row), true)
  process.env.ADAL_PC_NAME = 'DESKTOP-10RD4GN'
  assert.equal(W.pressedElsewhere(row), false); assert.ok(W.pressedHereTags().includes(row.pause_reason))
  delete process.env.ADAL_PC_NAME
  process.env.ADAL_BUSY_HANDOFF = '0'
  assert.equal(await W.busyHandOff(db, job, 'cpu', { me: 'X' }), '')
  delete process.env.ADAL_BUSY_HANDOFF
})

test('the Companion\'s view of a busy main PC: answering health is not away; back only after 30 s of answers', (t) => {
  process.env.ADAL_MAIN_SLOW = '0'; t.after(() => delete process.env.ADAL_MAIN_SLOW)   // (the 15 s answer window)
  E._resetForTest()
  const holder = 'main', state = { ok: false }
  const node = { roles: { isMain: () => false, holder: () => holder }, peerState: { get: () => state } }
  const d = (now) => E.decide({ main: false, full: true, node, env: {}, now })
  let now = Date.now()
  E.heardMainHealth(true, now)
  assert.equal(d(now).may, false, 'copying slow, health answers: the main PC is on')
  assert.equal(d(now + 60e3).may, false, 'still (health heard 60 s ago counts no more → down starts)')
  // Silent for 45 s+: away, this PC takes its runs.
  assert.equal(d(now + 60e3 + 46e3).may, true)
  // It answers again: kept away 30 s more, then back.
  const back = now + 120e3
  E.heardMainHealth(true, back)
  assert.equal(d(back + 1000).may, true, 'not back at once (no flapping)')
  for (let s = 5; s <= 31; s += 5) E.heardMainHealth(true, back + s * 1000)   // (asked every 5 s)
  assert.equal(d(back + 31e3).may, false, 'back after 30 s of answers')
  E._resetForTest()
})

test('a truly slow main PC (2 threads at 100 %, its health answered only every 70-80 s): never "away" — no flapping', () => {
  E._resetForTest()
  const node = { roles: { isMain: () => false, holder: () => 'main' }, peerState: { get: () => ({ ok: false }) } }
  const d = (now) => E.decide({ main: false, full: true, node, env: {}, now })
  const t0 = Date.now()
  let flips = 0, last = null
  // 10 minutes, a decision every 5 s; its health answers only now and then (70, 80, 70, 80 … s apart), late.
  for (let s = 0, next = 0, i = 0; s <= 600; s += 5) {
    if (s >= next) { E.heardMainHealth(true, t0 + s * 1000); next = s + (i++ % 2 ? 80 : 70) }
    const may = d(t0 + s * 1000).may
    if (last !== null && may !== last) flips++
    last = may
  }
  assert.equal(flips, 0, 'the queue stays the main PC\'s')
  assert.equal(last, false)
  E._resetForTest()
})
