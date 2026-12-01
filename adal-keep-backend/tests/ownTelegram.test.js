// Each agency's backups only into its own Telegram channel (2026-12-01): Adal's bot posts there (an admin of every
// agency's channel, so Adal Keep Admin restores them all); once the channel is proven by a test message nothing goes to
// Adal's shared storage chat; ADAL_OWN_TELEGRAM_ONLY=1 never uses the shared chat at all. Plus the backups list.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-owntg-'))
Object.assign(process.env, {
  SQLITE_PATH: path.join(dir, 'data.sqlite'), ADAL_BACKUP_STATE: path.join(dir, 'backup-state.json'), SECRETS_PATH: path.join(dir, 'secrets.enc'),
  ADAL_BACKUP_SAFE: path.join(dir, 'SafeStorage'), ADAL_UPLOADS_DIR: path.join(dir, 'uploads'), ADAL_BACKUP_TMP: path.join(dir, 'backup-tmp'),
  ACCOUNT_VAULT_KEY: path.join(dir, 'account-vault.key'), TELEGRAM_BOT_TOKEN: '1:adal-bot', TELEGRAM_STORAGE_CHAT: '-100999',
  SUPABASE_URL: '', SUPABASE_ANON_KEY: '',
})
delete process.env.ADAL_OWN_TELEGRAM_ONLY
// Telegram, pretend: which chat each piece went to.
const sentTo = [], asked = []
let botStatus = 'administrator'
const channels = { '@agency_backups': { id: -100777, title: 'Agency own backups', type: 'channel' }, '-100777': { id: -100777, title: 'Agency own backups', type: 'channel' }, '-100999': { id: '-100999', title: 'Adal storage', type: 'channel' } }
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url); asked.push(u)
  const json = (result, ok = true) => ({ ok: true, status: 200, json: async () => ok ? { ok: true, result } : { ok: false, description: result } })
  const body = opts.body instanceof FormData ? Object.fromEntries([...opts.body.entries()].filter(([k]) => k === 'chat_id')) : (() => { try { return JSON.parse(opts.body || '{}') } catch { return {} } })()
  if (u.endsWith('/sendDocument')) { sentTo.push(String(body.chat_id)); return json({ message_id: sentTo.length, document: { file_id: `f${sentTo.length}` } }) }
  if (u.endsWith('/getChat')) return channels[String(body.chat_id)] ? json(channels[String(body.chat_id)]) : json('Bad Request: chat not found', false)
  if (u.endsWith('/getMe')) return json({ id: 42, username: 'adal_keep_bot' })
  if (u.endsWith('/getChatMember')) return json({ status: botStatus })
  if (u.endsWith('/sendMessage')) { sentTo.push('msg:' + body.chat_id); return json({ message_id: 1 }) }
  return json({})
}
const { default: knex } = await import('knex')
const db = knex({ client: 'sqlite3', connection: { filename: process.env.SQLITE_PATH }, useNullAsDefault: true })
const bk = await import('../src/services/telegramBackup.js')
test.after(async () => { await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })

test('the channel as people paste it', () => {
  assert.equal(bk.channelRef('https://t.me/agency_backups'), '@agency_backups')
  assert.equal(bk.channelRef('t.me/agency_backups/'), '@agency_backups')
  assert.equal(bk.channelRef('agency_backups'), '@agency_backups')
  assert.equal(bk.channelRef('-1004344275115'), '-1004344275115')
  assert.equal(bk.channelRef('t.me/+AbCdEf'), '')   // an invite link: not a channel the bot can name
})

test("no own channel yet: Adal's shared chat as before; ADAL_OWN_TELEGRAM_ONLY=1: never", async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name') })
  bk.ensureBackupKey()
  assert.equal(bk.getConfig().chat_id, '-100999')
  assert.equal(bk.getConfig().own_channel, false)
  process.env.ADAL_OWN_TELEGRAM_ONLY = '1'
  try {
    assert.equal(bk.getConfig().chat_id, '')
    await assert.rejects(bk.runBackup(db, { force: true }), /not set up/)
    assert.equal(sentTo.length, 0)
  } finally { delete process.env.ADAL_OWN_TELEGRAM_ONLY }
})

test('the channel is proven before it is used: not found, not an admin, or the shared chat are refused', async () => {
  await assert.rejects(bk.setChannel('t.me/nobody_here'), /cannot see that channel/)
  botStatus = 'member'
  await assert.rejects(bk.setChannel('@agency_backups'), /not an admin/)
  botStatus = 'administrator'
  await assert.rejects(bk.setChannel('-100999'), /shared storage chat/)
  assert.equal(bk.getConfig().own_channel, false)
})

test("its own channel: a test message, then every piece goes there with Adal's bot — none to the shared chat", async () => {
  const r = await bk.setChannel('https://t.me/agency_backups', { agency: 'Test agency' })
  assert.deepEqual([r.ok, r.id, r.title], [true, '-100777', 'Agency own backups'])
  assert.ok(sentTo.includes('msg:-100777'))   // the test message
  const c = bk.getConfig()
  assert.deepEqual([c.chat_id, c.own_channel, c.channel_title, c.shared], ['-100777', true, 'Agency own backups', false])
  sentTo.length = 0
  assert.equal((await bk.runBackup(db, { force: true })).ok, true)
  assert.ok(sentTo.length > 0)
  assert.ok(sentTo.every(c => c === '-100777'), sentTo.join(','))
  assert.ok(asked.filter(u => u.endsWith('/sendDocument')).every(u => u.includes('/bot1:adal-bot/')))
  // ADAL_OWN_TELEGRAM_ONLY=1 keeps it there too.
  process.env.ADAL_OWN_TELEGRAM_ONLY = '1'
  try { assert.equal(bk.getConfig().chat_id, '-100777') } finally { delete process.env.ADAL_OWN_TELEGRAM_ONLY }
})

test('the backups list: when, how big, what is in it, which PC, which channel — never the key', () => {
  const h = bk.getConfig().history
  assert.ok(h.length >= 1)
  const last = h[h.length - 1]
  assert.ok(last.file_id && last.at && last.pc === os.hostname())
  assert.ok(last.bytes > 0, JSON.stringify(last))
  assert.equal(last.channel, 'Agency own backups')
  assert.equal(last.profiles, 0)
  assert.equal(JSON.stringify(h).includes(process.env.TELEGRAM_BOT_TOKEN), false)
  assert.equal(Object.keys(last).some(k => /key|password|token/i.test(k)), false)
})
