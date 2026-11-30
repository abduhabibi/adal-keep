// Only the agency's own Telegram (2026-11-30): with ADAL_OWN_TELEGRAM_ONLY=1 Adal's shared bot and channel are never used.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-owntg-'))
Object.assign(process.env, {
  SQLITE_PATH: path.join(dir, 'data.sqlite'), ADAL_BACKUP_STATE: path.join(dir, 'backup-state.json'), SECRETS_PATH: path.join(dir, 'secrets.enc'),
  ADAL_BACKUP_SAFE: path.join(dir, 'SafeStorage'), ADAL_UPLOADS_DIR: path.join(dir, 'uploads'), ADAL_BACKUP_TMP: path.join(dir, 'backup-tmp'),
  ACCOUNT_VAULT_KEY: path.join(dir, 'account-vault.key'), TELEGRAM_BOT_TOKEN: '1:shared-adal-bot', TELEGRAM_STORAGE_CHAT: '-100shared',
  SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ADAL_OWN_TELEGRAM_ONLY: '1',
})
const asked = []
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url); asked.push(u)
  const json = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) })
  if (u.endsWith('/sendDocument')) return json({ document: { file_id: `f${asked.length}` } })
  if (u.endsWith('/getChat')) return json({ id: -100777, title: 'Agency own channel', type: 'channel' })
  return json({})
}
const { default: knex } = await import('knex')
const db = knex({ client: 'sqlite3', connection: { filename: process.env.SQLITE_PATH }, useNullAsDefault: true })
const bk = await import('../src/services/telegramBackup.js')
test.after(async () => { await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })

test("no own bot: Adal's shared bot and channel are not used (no Telegram at all, and no online copy here: not set up)", async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name') })
  bk.ensureBackupKey()
  const c = bk.getConfig()
  assert.equal(c.has_token, false); assert.equal(c.chat_id, ''); assert.equal(c.shared, false); assert.equal(c.own_only, true)
  await assert.rejects(bk.runBackup(db, { force: true }), /not set up/)
  assert.equal(asked.filter(u => u.includes('shared-adal-bot')).length, 0)
})

test("its own bot and channel: the backup goes there, never with the shared bot", async () => {
  bk.saveConfig({ bot_token: '2:agency-own-bot', chat_id: '-100777' })
  assert.equal(bk.getConfig().chat_id, '-100777')
  assert.equal((await bk.runBackup(db, { force: true })).ok, true)
  const sent = asked.filter(u => u.endsWith('/sendDocument'))
  assert.ok(sent.length > 0)
  assert.ok(sent.every(u => u.includes('2:agency-own-bot')))
  assert.equal(asked.filter(u => u.includes('shared-adal-bot')).length, 0)
})

test("its own bot but Adal's storage channel: refused as a channel", () => {
  bk.saveConfig({ chat_id: '-100shared' })
  assert.equal(bk.getConfig().chat_id, '')
})
