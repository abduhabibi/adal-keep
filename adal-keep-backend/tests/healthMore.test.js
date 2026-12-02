// The PC's health in plain words (services/pcHealth.js moreHealth): copying with another PC stopped a day ago, no
// good backup for 2 days, the database still busy after every try; nothing said when all is well.
import test from 'node:test'
import assert from 'node:assert/strict'
import { moreHealth, pcCalls } from '../src/services/pcHealth.js'

const H = 3600_000, now = Date.now()
const node = (pcs, peer = new Map()) => ({ engine: { pcId: 'me', db: { raw: async () => pcs } }, peerState: peer })

test('all well: nothing', async () => {
  const m = await moreHealth({ now, node: node([{ pc_id: 'me' }, { pc_id: 'y', name: "Yusra's PC", seen_at: new Date(now - H).toISOString() }]),
    backup: { mine: true, last_good_at: new Date(now - 3 * H).toISOString() }, fails: [now - 2 * H] })
  assert.deepEqual(m, [])
})

test('copying stopped, no backup, busy: one plain line each', async () => {
  const m = await moreHealth({ now, node: node([{ pc_id: 'y', name: "Yusra's PC", seen_at: new Date(now - 30 * H).toISOString() }, { pc_id: 'z', name: 'Off PC', seen_at: null }]),
    backup: { mine: true, last_good_at: new Date(now - 3 * 24 * H).toISOString(), last_error: 'Telegram: Forbidden' }, fails: [now - 60_000, now - 120_000] })
  const calls = pcCalls({ at: new Date(now).toISOString(), more: m })
  assert.deepEqual(calls.map(c => c.run_id), [-103, -104, -105])
  assert.match(calls[0].title, /Yusra's PC has not copied with this PC since 30 hours ago/)
  assert.match(calls[1].title, /No backup to Telegram since 3 days ago/)
  assert.match(calls[1].body, /Forbidden/)
  assert.match(calls[2].title, /too busy 2 times/)
  // A peer seen just now on the network counts, even when its row is old.
  const m2 = await moreHealth({ now, node: node([{ pc_id: 'y', name: 'Y', seen_at: new Date(now - 30 * H).toISOString() }], new Map([['y', { seen: now - 60_000 }]])) })
  assert.deepEqual(m2, [])
  // Backups are not this PC's job (another PC holds the main role): not said here.
  assert.deepEqual(await moreHealth({ now, backup: { mine: false, last_good_at: null } }), [])
})

test('off switch: ADAL_HEALTH_MORE=0', () => {
  process.env.ADAL_HEALTH_MORE = '0'
  try { assert.deepEqual(pcCalls({ at: new Date().toISOString(), more: [{ kind: 'busy', n: 3 }] }), []) } finally { delete process.env.ADAL_HEALTH_MORE }
})
