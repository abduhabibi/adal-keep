// Settings → Backup's one plain line (2026-12-01): "Last backup 14:20 to <channel> — OK", or the plain reason it failed.
import test from 'node:test'
import assert from 'node:assert/strict'
const { backupLine, plainReason } = await import('../../adal-keep-frontend/src/lib/backupLine.js')

const now = new Date('2026-12-01T14:30:00')
test('OK to its own channel, to the shared chat, to the online storage', () => {
  const at = new Date('2026-12-01T14:20:00').toISOString()
  assert.deepEqual(backupLine({ last_ok: at, own_channel: true, channel_title: 'Nuzla backups', chat_id: '-1004344275115' }, now), { ok: true, text: 'Last backup 14:20 to Nuzla backups — OK' })
  assert.equal(backupLine({ last_ok: at, own_channel: false, chat_id: '-1001' }, now).text, "Last backup 14:20 to Adal's shared chat — OK")
  assert.equal(backupLine({ last_ok: at, chat_id: '' }, now).text, 'Last backup 14:20 to the online storage — OK')
})
test('a newer failure says why, plainly; an older one does not hide a newer success', () => {
  const ok = new Date('2026-11-30T13:00:00').toISOString(), bad = new Date('2026-12-01T13:05:00').toISOString()
  const l = backupLine({ last_ok: ok, last_error: 'Telegram: Bad Request: chat not found', last_error_at: bad, own_channel: true }, now)
  assert.equal(l.ok, false)
  assert.equal(l.text, 'Last backup 13:05 failed: the bot is no longer an admin of the channel (add it back as an admin)')
  assert.equal(backupLine({ last_ok: bad, last_error: 'x', last_error_at: ok, own_channel: true, channel_title: 'C' }, now).ok, true)
  assert.equal(plainReason('No connection to Telegram (ETIMEDOUT)'), 'no internet connection to Telegram')
  assert.equal(backupLine({}, now).text, 'No backup yet')
})
