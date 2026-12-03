// The main PC moved to another address (2026-12-03, KKK Wi-Fi: DESKTOP-1ACAO6S from 192.168.1.7 to .10; a Companion
// kept the old main_url for a long time): the saved address is asked every 5 s and, dead twice (or 20 s), the
// broadcast, its computer name and the /24 are searched at once; only the same instance is taken; the new address is
// saved with the key kept and logged plainly. Here the addresses are 127.0.0.x with real small servers.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import { watchMain, findMainFast, scanTargets } from '../src/services/findMain.js'

function fakePC(ip, port, health) {
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/health') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ status: 'ok', ...health })) }
    else { res.statusCode = 404; res.end() }
  })
  return new Promise((ok, bad) => { srv.once('error', bad); srv.listen(port, ip, () => ok({ url: `http://${ip}:${srv.address().port}`, port: srv.address().port, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r) }) })) })
}
const MAIN = { role: 'main', instance: '2f3fa01bb33fc3ea', host: 'DESKTOP-1ACAO6S' }

// mainPC.js as it would be on DESKTOP-RPFQ8LN (a Companion with its own copy).
function fakeMP(url) {
  const f = { mode: 'companion', main_url: url, pc_key: 'k', pc_key_for: url }
  return {
    f,
    mainURL: () => f.main_url, isCompanion: () => f.mode === 'companion', isFollower: () => false, instanceId: () => 'rpfq8lnrpfq8lnaa',
    mainFacts: (set) => { if (set) { f.main_instance = set.instance; f.main_host = set.host } return { instance: f.main_instance || '', host: f.main_host || '' } },
    saveFoundMain: (u) => { if (f.pc_key_for === f.main_url) f.pc_key_for = u; f.main_url = u },
  }
}

test('the main PC moves from .7 to .10 (another agency\'s PC at .9): healed within 30 s, saved, logged plainly', async () => {
  const old = await fakePC('127.0.0.7', 0, MAIN)
  const other = await fakePC('127.0.0.9', old.port, { role: 'main', instance: 'ffffffffffffffff', host: 'OTHER' })
  const mp = fakeMP(old.url)
  const lines = []
  const w = watchMain({ mp, timer: false, log: { log: (l) => lines.push(l) }, deps: { broadcast: async () => null, lookup: async () => [], targets: () => ['127.0.0.8', '127.0.0.9', '127.0.0.10', '127.0.0.11'] } })
  let t = 1_000_000
  assert.equal(await w.step(t), false)
  assert.deepEqual(mp.mainFacts(), { instance: MAIN.instance, host: MAIN.host }, 'learned while it answers')
  await old.close()
  const moved = await fakePC('127.0.0.10', old.port, MAIN)
  try {
    const start = t
    while (mp.mainURL() !== moved.url && t - start <= 30000) { t += 5000; await w.step(t) }
    assert.equal(mp.mainURL(), moved.url)
    assert.ok(t - start <= 30000, `healed after ${(t - start) / 1000} s`)
    assert.equal(mp.f.pc_key_for, moved.url, 'its key kept for the new address')
    assert.ok(lines.some(l => l.startsWith('[main-pc] found DESKTOP-1ACAO6S at 127.0.0.10 (was 127.0.0.7')), lines.join('\n'))
    assert.equal(w.answeredRecently(60000, t), true)
  } finally { await moved.close(); await other.close() }
})

test('found by its Windows computer name, and by the broadcast; never this PC itself or the old address', async () => {
  const pc = await fakePC('127.0.0.12', 0, MAIN)
  try {
    const byName = await findMainFast({ old: `http://127.0.0.7:${pc.port}`, instance: MAIN.instance, host: MAIN.host,
      deps: { broadcast: async () => null, targets: () => [], lookup: async (h) => h === 'DESKTOP-1ACAO6S' ? ['127.0.0.12'] : [] } })
    assert.deepEqual([byName.url, byName.how], [pc.url, 'name'])
    const byBroadcast = await findMainFast({ old: `http://127.0.0.7:${pc.port}`, instance: MAIN.instance, deps: { broadcast: async () => pc.url, targets: () => [], lookup: async () => [] } })
    assert.equal(byBroadcast.how, 'broadcast')
    // No instance known yet: a main PC that is not this PC.
    assert.equal(await findMainFast({ old: pc.url, ownInstance: 'x', deps: { broadcast: async () => pc.url, targets: () => [], lookup: async () => [] } }), null, 'the old address is not "found"')
    assert.equal(await findMainFast({ old: 'http://127.0.0.7:1', ownInstance: MAIN.instance, deps: { broadcast: async () => pc.url, targets: () => [], lookup: async () => [] } }), null, 'this PC itself')
  } finally { await pc.close() }
})

test('the /24 to scan: this PC\'s networks, never Tailscale or itself', () => {
  const t = scanTargets(['192.168.1.8', '100.101.102.103'])
  assert.equal(t.length, 253)
  assert.ok(t.includes('192.168.1.10') && !t.includes('192.168.1.8') && !t.some(x => x.startsWith('100.')))
})

test('off: ADAL_FIND_MAIN_FAST=0 — nothing asked, nothing changed', async () => {
  process.env.ADAL_FIND_MAIN_FAST = '0'
  try {
    const mp = fakeMP('http://127.0.0.7:1')
    const w = watchMain({ mp, timer: false, deps: { health: async () => { throw new Error('asked') } } })
    for (let i = 0; i < 6; i++) assert.equal(await w.step(1e6 + i * 5000), false)
    assert.equal(mp.mainURL(), 'http://127.0.0.7:1')
  } finally { delete process.env.ADAL_FIND_MAIN_FAST }
})
