// An update copied over the office network goes on where it stopped (2026-12-02: 114 MB did not get across to
// DESKTOP-1ACAO6S over its USB Wi-Fi stick): a server that drops the copy part way, twice, still ends with every byte.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-resume-'))
process.env.ADAL_PEER_PIECES = path.join(tmp, 'pieces')
process.env.ADAL_LAN_IDLE_MS = '1500'
const P = await import('../src/services/peerUpdate.js')
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

const BIG = crypto.randomBytes(3 * 1024 * 1024)
// A Companion whose line drops: the first `drops` answers stop after `cut` bytes; it answers "Range" as Go's ServeFile.
function flaky({ drops = 2, cut = 700_000, stall = false } = {}) {
  const s = { asked: [], drops }
  s.server = http.createServer((req, res) => {
    const m = /bytes=(\d+)-/.exec(req.headers.range || '')
    const from = m ? Number(m[1]) : 0
    s.asked.push(from)
    const body = BIG.subarray(from)
    res.writeHead(m ? 206 : 200, { 'content-length': body.length, ...(m ? { 'content-range': `bytes ${from}-${BIG.length - 1}/${BIG.length}` } : {}) })
    if (s.drops-- > 0) { res.write(body.subarray(0, cut)); if (stall) return; return setTimeout(() => res.destroy(), 20) }   // (dropped / hangs)
    res.end(body)
  })
  return new Promise(ok => s.server.listen(0, '127.0.0.1', () => { s.url = `http://127.0.0.1:${s.server.address().port}`; ok(s) }))
}

test('dropped twice part way: goes on from where it stopped, every byte right', async (t) => {
  const s = await flaky(); t.after(() => s.server.close())
  const dest = path.join(tmp, 'a.bin')
  assert.equal(await P.getToFile(`${s.url}/x`, dest, { pauses: [10] }), true)
  assert.ok(fs.readFileSync(dest).equals(BIG))
  assert.equal(s.asked[0], 0)
  assert.ok(s.asked[1] > 0 && s.asked[2] > s.asked[1], `asked from ${s.asked.join(', ')}: never from the start again`)
  assert.equal(fs.existsSync(dest + '.part'), false)
})

test('a line that hangs (no byte for a while) counts as dropped and goes on', async (t) => {
  const s = await flaky({ drops: 1, stall: true }); t.after(() => { s.server.closeAllConnections(); s.server.close() })
  const dest = path.join(tmp, 'b.bin')
  assert.equal(await P.getToFile(`${s.url}/x`, dest, { pauses: [10] }), true)
  assert.ok(fs.readFileSync(dest).equals(BIG))
})

test('given up for now: what came stays, and the next look starts from there', async (t) => {
  const s = await flaky({ drops: 5 }); t.after(() => s.server.close())
  const dest = path.join(tmp, 'c.bin')
  assert.equal(await P.getToFile(`${s.url}/x`, dest, { tries: 2, pauses: [10] }), false)
  const kept = fs.statSync(dest + '.part').size
  assert.ok(kept >= 1_000_000, `${kept} bytes kept`)
  s.drops = 0
  assert.equal(await P.getToFile(`${s.url}/x`, dest, { pauses: [10] }), true)
  assert.equal(s.asked.at(-1), kept)
  assert.ok(fs.readFileSync(dest).equals(BIG))
})

test('off switch: ADAL_LAN_RESUME=0', () => {
  process.env.ADAL_LAN_RESUME = '0'
  try { assert.equal(P.lanResumeOn(), false) } finally { delete process.env.ADAL_LAN_RESUME }
})
