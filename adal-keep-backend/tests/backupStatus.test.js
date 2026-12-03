/**
 * backupStatus.test.js — the backup said plainly (the owner, 2026-12-03): connected or not, to which channel, last
 * backup, documents; on a PC whose backups another office PC makes (Yusra's PC, a Companion): "made by <PC>", from
 * that PC through the PCs' own key, kept for when it is off; ADAL_BACKUP_STATUS_LINE=0: GET /api/backup as before.
 * (data/main-pc.json is written for the Companion case and put back exactly as it was.)
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import express from 'express'
import { fileURLToPath } from 'url'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-status-'))
process.env.ADAL_BACKUP_STATUS_FILE = path.join(tmp, 'main-status.json')
process.env.ACCOUNT_VAULT_KEY ||= path.join(tmp, 'vault.key')
const S = await import('../src/services/backupStatus.js')
const MAIN_PC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'main-pc.json')
const had = fs.existsSync(MAIN_PC) ? fs.readFileSync(MAIN_PC) : null
after(() => { if (had) fs.writeFileSync(MAIN_PC, had); else fs.rmSync(MAIN_PC, { force: true }); for (const f of ['.bak', '.tmp']) fs.rmSync(MAIN_PC + f, { force: true }) })

test('the summary: own channel, Adal\'s storage, nothing, a newer failure', () => {
  const own = S.statusOf({ own_channel: true, channel_title: 'Nuzla Backup', chat_id: '-100', last_ok: '2026-12-03T10:00:00Z', files_sent: 120, files_total: 130 }, { by: 'DESKTOP-1ACAO6S' })
  assert.deepEqual([own.connected, own.channel, own.by, own.here, own.files_sent], [true, 'Nuzla Backup', 'DESKTOP-1ACAO6S', true, 120])
  assert.equal(S.statusOf({ shared: true, shared_ready: true, last_ok: '2026-12-03T10:00:00Z' }).channel, "Adal's backup storage")
  const none = S.statusOf({ shared: true, shared_ready: true })
  assert.equal(none.connected, false); assert.equal(none.channel, null)
  assert.equal(S.statusOf({ own_channel: true, last_ok: '2026-12-01', last_error: 'chat not found', last_error_at: '2026-12-02' }).last_error, 'chat not found')
  assert.equal(S.statusOf({ own_channel: true, last_ok: '2026-12-03', last_error: 'old', last_error_at: '2026-12-02' }).last_error, null)
  assert.ok(!('chat_id' in own) && !('has_token' in own))   // nothing secret in the line
})

async function serve(app) { const s = await new Promise(ok => { const x = app.listen(0, '127.0.0.1', () => ok(x)) }); return { url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise(ok => s.close(ok)) } }

test('a Companion: the main PC\'s line (made by it), kept while it is off', async () => {
  const mainStatus = { by: 'DESKTOP-1ACAO6S', here: true, connected: true, channel: 'Nuzla Backup', last_ok: '2026-12-03T10:00:00Z', files_sent: 120, files_total: 130 }
  let asked = null
  const fake = http.createServer((req, res) => { asked = req.headers['x-adal-pc']; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ progress: {}, status: mainStatus, chat_id: '-100' })) })
  await new Promise(ok => fake.listen(0, '127.0.0.1', ok))
  fs.mkdirSync(path.dirname(MAIN_PC), { recursive: true })
  fs.writeFileSync(MAIN_PC, JSON.stringify({ mode: 'companion', main_url: `http://127.0.0.1:${fake.address().port}`, pc_key: 'pc-key-1' }))
  const { default: router } = await import('../src/routes/backup.js')
  const app = express(); app.use(express.json()); app.use('/api', router)
  const s = await serve(app)
  try {
    const j = await (await fetch(`${s.url}/api/backup`)).json()
    assert.equal(asked, 'pc-key-1')
    assert.equal(j.on_main, true)
    assert.deepEqual([j.status.by, j.status.here, j.status.connected, j.status.channel, j.status.files_sent], ['DESKTOP-1ACAO6S', false, true, 'Nuzla Backup', 120])
    assert.ok(!('chat_id' in j))
    await new Promise(ok => fake.close(ok))
    const k = await (await fetch(`${s.url}/api/backup`)).json()
    assert.equal(k.status.by, 'DESKTOP-1ACAO6S'); assert.equal(k.status.stale, true); assert.equal(k.status.here, false)
    process.env.ADAL_BACKUP_STATUS_LINE = '0'
    assert.ok(!('status' in await (await fetch(`${s.url}/api/backup`)).json()))
  } finally { delete process.env.ADAL_BACKUP_STATUS_LINE; await s.close(); fake.close() }
})

test('the PC that makes the backups: "here" on itself; a window from another office PC is told who makes them', async () => {
  if (had) fs.writeFileSync(MAIN_PC, had); else fs.rmSync(MAIN_PC, { force: true })
  const { default: router } = await import('../src/routes/backup.js')
  const app = express(); app.use(express.json())
  app.use((req, res, next) => { if (req.headers['x-test-companion']) req.pcAccess = { id: 7 }; next() })   // a Companion's window, let in by its key
  app.use('/api', router)
  const s = await serve(app)
  try {
    const own = await (await fetch(`${s.url}/api/backup`)).json()
    assert.equal(own.status.here, true); assert.equal(own.status.by, os.hostname()); assert.equal(own.on_main, undefined)
    const other = await (await fetch(`${s.url}/api/backup`, { headers: { 'x-test-companion': '1', 'x-forwarded-for': '192.168.1.20' } })).json()
    assert.equal(other.status.here, false)
  } finally { await s.close() }
})
