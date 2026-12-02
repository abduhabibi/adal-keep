// A run pressed at another office PC (pressedPC.js), on the real queue and the real claim (worker.claimNextJob):
// tagged by the PC's computer name, so its own robots take it; a tag no robots answer to ("Pressed on Office PC", the
// name typed at its approval — DESKTOP-10RD4GN, 2026-12-02: 3 runs stuck) is put right: the PC's computer name when
// the PC is known, else this PC takes it after 90 s.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const P = await import('../src/services/pressedPC.js')
const W = await import('../src/services/worker.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('automation_queue', t => { t.bigInteger('id').primary(); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status'); t.string('pause_reason'); t.integer('current_step'); t.text('context'); t.text('log'); t.string('created_at'); t.string('updated_at'); t.string('started_at'); t.string('finished_at'); t.integer('priority') })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value') })
  return db
}
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString()

test('the tag is the PC\'s computer name (its adal-companion\'s announcement), not the name typed at its approval', async () => {
  const RB = await import('../src/services/remoteBrowsers.js')
  RB.registerDevice({ id: 'pc10rd', name: 'Office PC' }, '192.168.1.15', { token: 'x'.repeat(20), name: 'DESKTOP-10RD4GN', port: 47810 })
  assert.equal(await P.pressedName({ id: 'pc10rd', name: 'Office PC' }), 'DESKTOP-10RD4GN')
  assert.equal(await P.pressedName({ id: 'unknown', name: 'Office PC' }), 'Office PC', 'no announcement: the typed name')
  process.env.ADAL_PRESSED_BY_HOST = '0'
  assert.equal(await P.pressedName({ id: 'pc10rd', name: 'Office PC' }), 'Office PC')
  delete process.env.ADAL_PRESSED_BY_HOST
})

test('stuck "Pressed on Office PC" runs: to the PC\'s computer name (its robots take them), else taken here after 90 s', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  const row = (id, reason, ago) => ({ id, profile_id: id, workflow_id: 'musaned_add_candidate', status: 'pending', pause_reason: reason, current_step: 0, context: '{}', log: '[]', created_at: at(ago), updated_at: at(ago) })
  await db('automation_queue').insert([
    row(1796211704910001, 'Pressed on Office PC', 3 * 3600e3),      // DESKTOP-10RD4GN's, 3 hours
    row(1796211704489001, 'Pressed on Office PC', 4 * 86400e3),     // from 2026-11-28
    row(1796211704500001, 'Pressed on Gone PC', 5 * 60e3),          // a PC nobody knows: taken here
    row(1796211704600001, 'Pressed on Gone PC', 10e3),              // … but not before 90 s
    row(1796211704700001, 'Pressed on DESKTOP-1ACAO6S', 3600e3),    // this PC's own: left to its robots
    row(1796211704800001, 'Pressed on DESKTOP-RPFQ8LN', 3600e3),    // a PC announced now: left to its robots
  ])
  const opts = { ownNames: ['DESKTOP-1ACAO6S'], live: [{ id: 'rp', name: 'DESKTOP-RPFQ8LN' }], known: [{ id: 'pc10rd', name: 'Office PC' }, { id: 'rp', name: 'Reception' }], hostOf: (id) => ({ pc10rd: 'DESKTOP-10RD4GN', rp: 'DESKTOP-RPFQ8LN' })[id] || '', log: () => {} }
  const done = await P.rescueRound(db, opts)
  const reason = async (id) => (await db('automation_queue').where('id', id).first()).pause_reason
  assert.equal(await reason(1796211704910001), 'Pressed on DESKTOP-10RD4GN')
  assert.equal(await reason(1796211704489001), 'Pressed on DESKTOP-10RD4GN')
  assert.equal(await reason(1796211704500001), null, 'nobody answers: this PC takes it')
  assert.equal(await reason(1796211704600001), 'Pressed on Gone PC', 'not yet: 90 s')
  assert.equal(await reason(1796211704700001), 'Pressed on DESKTOP-1ACAO6S')
  assert.equal(await reason(1796211704800001), 'Pressed on DESKTOP-RPFQ8LN')
  assert.equal(done.length, 3)
  // Her PC announced (its robots there): nothing more to put right. Her PC off: hers too are taken here, 90 s later.
  const withHer = { ...opts, live: [...opts.live, { id: 'pc10rd', name: 'DESKTOP-10RD4GN' }] }
  assert.deepEqual(await P.rescueRound(db, withHer), [], 'once: nothing more to put right')
  assert.deepEqual(await P.rescueRound(db, opts), [], 'her PC off: not before 90 s')
  assert.equal((await P.rescueRound(db, { ...opts, now: Date.now() + 91e3 })).filter(d => d.from === 'DESKTOP-10RD4GN').length, 2)
  await db('automation_queue').whereIn('id', [1796211704910001, 1796211704489001]).update({ pause_reason: 'Pressed on DESKTOP-10RD4GN' })

  // The real claim: DESKTOP-10RD4GN's robots take its runs; the main PC's robots take the one let go, not hers.
  const host = process.env.ADAL_PC_NAME
  t.after(() => { if (host === undefined) delete process.env.ADAL_PC_NAME; else process.env.ADAL_PC_NAME = host })
  process.env.ADAL_PC_NAME = 'DESKTOP-1ACAO6S'
  const mainTakes = await W.claimNextJob(db)
  assert.equal(String(mainTakes?.id), '1796211704500001', 'the main PC: the run nobody answered for (its own one next)')
  assert.equal(W.pressedElsewhere({ pause_reason: 'Pressed on DESKTOP-10RD4GN' }), true, 'hers stay hers on the main PC')
  process.env.ADAL_PC_NAME = 'DESKTOP-10RD4GN'
  assert.equal(W.pressedElsewhere({ pause_reason: 'Pressed on DESKTOP-10RD4GN' }), false, 'her own robots take them')
})

test('off: ADAL_PRESSED_RESCUE=0 — nothing started', () => {
  process.env.ADAL_PRESSED_RESCUE = '0'
  P.startPressedRescue(null)
  delete process.env.ADAL_PRESSED_RESCUE
})

test('the real one: let in as "Office PC" by one record, announcing as DESKTOP-10RD4GN by another — matched; never her browser from here', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  const { seal, open } = await import('../src/services/accountVault.js')
  const row = (id, reason, ctx) => ({ id, profile_id: id, workflow_id: 'musaned_add_candidate', status: 'pending', pause_reason: reason, current_step: 0, context: seal(JSON.stringify(ctx)), log: '[]', created_at: at(3600e3), updated_at: at(3600e3) })
  await db('automation_queue').insert([
    row(1796211704910001, 'Pressed on Office PC', {}),                          // by the address the record was let in from
    row(1796211704489001, 'Pressed on Office PC', { on_device: 'sync:pc15' }),  // by the browser it was meant for
    row(1796211704300001, 'Pressed on Old PC', { on_device: 'gone' }),          // nobody: taken here, in this PC's browser
  ])
  const known = [{ id: 'a1b2c3', name: 'Office PC', last_ip: '::ffff:192.168.1.15' }]   // its access record (no announcement by this id)
  const live = [{ id: 'sync:pc15', name: 'DESKTOP-10RD4GN', typed: 'DESKTOP-10RD4GN', ip: '192.168.1.15' }]   // announced as an agency peer
  const hostOf = (id) => live.find(d => d.id === id)?.name || ''
  const done = await P.rescueRound(db, { ownNames: ['DESKTOP-1ACAO6S'], live, known, hostOf, log: () => {} })
  const get = async (id) => db('automation_queue').where('id', id).first()
  assert.equal((await get(1796211704910001)).pause_reason, 'Pressed on DESKTOP-10RD4GN', 'by its address')
  assert.equal((await get(1796211704489001)).pause_reason, 'Pressed on DESKTOP-10RD4GN', 'by its browser\'s id')
  const old = await get(1796211704300001)
  assert.equal(old.pause_reason, null)
  assert.equal(JSON.parse(open(old.context)).on_device, undefined, 'taken here: in this PC\'s own browser, not driven from afar')
  assert.equal(done.length, 3)
  // Let in under its own typed name and announcing it (the device record's "typed").
  await db('automation_queue').insert(row(1796211704200001, 'Pressed on Yusra', {}))
  await P.rescueRound(db, { ownNames: [], live: [{ id: 'x', name: 'DESKTOP-10RD4GN', typed: 'Yusra', ip: '10.0.0.9' }], known: [], hostOf: () => '', log: () => {} })
  assert.equal((await get(1796211704200001)).pause_reason, 'Pressed on DESKTOP-10RD4GN')
})
