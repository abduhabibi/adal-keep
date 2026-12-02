// A scan from a computer this PC has not said Yes to goes to the file tray only (2026-12-02).
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import multer from 'multer'
import http from 'http'
import os from 'os'
import { ingestGuard, ingestGuardOn } from '../src/services/ingestGuard.js'

async function withApp(fn, { local = false } = {}) {
  const app = express()
  if (!local) app.use((req, res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: '192.168.1.77', configurable: true }); next() })
  app.post('/api/companion/ingest', ingestGuard)
  app.post('/api/companion/ingest', multer({ dest: os.tmpdir() }).single('file'), (req, res) => res.json({ profile: req.body?.profile_id || req.query?.profile_id || null, tray: !!req.adalTrayOnly }))
  const server = http.createServer(app).listen(0)
  try { return await fn(`http://127.0.0.1:${server.address().port}/api/companion/ingest`) } finally { server.close() }
}
const send = (u, q = '') => { const fd = new FormData(); fd.append('profile_id', '42'); fd.append('file', new Blob(['x']), 'p.jpg'); return fetch(u + q, { method: 'POST', body: fd }).then(r => r.json()) }

test('another computer: the file comes, its profile number does not (tray only)', async () => {
  await withApp(async (u) => {
    assert.deepEqual(await send(u), { profile: null, tray: true })
    assert.deepEqual(await send(u, '?profile_id=42'), { profile: null, tray: true })
  })
})
test('this PC itself: attached as before; off switch: as before', async () => {
  await withApp(async (u) => assert.deepEqual(await send(u), { profile: '42', tray: false }), { local: true })
  process.env.ADAL_INGEST_GUARD = '0'
  try { await withApp(async (u) => assert.deepEqual(await send(u), { profile: '42', tray: false })) } finally { delete process.env.ADAL_INGEST_GUARD }
  assert.equal(ingestGuardOn({}), true)
})
