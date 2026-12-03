// The official WhatsApp Business as an optional sender: configured in Settings (token sealed, never shown), the same transport shape as the others,
// a mock of Meta's Graph API. Nothing real is called.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabiz-'))
process.env.ACCOUNT_VAULT_KEY = path.join(dir, 'k')
const B = await import('../src/services/waBusiness.js')
const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
after(async () => { await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })

const graphMock = () => {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', auth: init.headers?.Authorization, body: init.body })
    const ok = (j) => ({ ok: true, status: 200, json: async () => j })
    if (/\/media$/.test(url)) return ok({ id: 'MEDIA1' })
    if (/\/messages$/.test(url)) return ok({ messages: [{ id: 'wamid.ABC' }] })
    if (/fields=display_phone_number/.test(url)) return ok({ display_phone_number: '+251 11 000 0000', verified_name: 'Nuzla Agency' })
    return { ok: false, status: 404, json: async () => ({}) }
  }
  return { f, calls }
}

test('off by default; nothing can be switched on without the number id and the token', async () => {
  assert.deepEqual(await B.publicConfig(db), { allowed: true, enabled: false, phone_number_id: '', version: 'v21.0', token_set: false })
  await assert.rejects(B.setConfig(db, { enabled: true }), /phone number id and the access token/)
  await assert.rejects(B.businessTransport(db), /not switched on/)
})

test('the token is kept sealed and never given back', async () => {
  const pub = await B.setConfig(db, { enabled: true, phone_number_id: '1055 5555 5555', token: 'EAAGsecretTOKEN123' })
  assert.equal(pub.enabled, true); assert.equal(pub.token_set, true); assert.equal(pub.phone_number_id, '105555555555')
  assert.ok(!JSON.stringify(pub).includes('secretTOKEN'))
  const raw = (await db('settings').where({ key: 'wa_business' }).first()).value
  assert.ok(!raw.includes('secretTOKEN'), 'sealed in the database')
  assert.equal((await B.secret(db)).token, 'EAAGsecretTOKEN123')
  // a change that does not name the token keeps it
  await B.setConfig(db, { version: 'v22.0' }); assert.equal((await B.secret(db)).token, 'EAAGsecretTOKEN123')
})

test('send: the file goes up as it is, then a document message with the caption to the agent\'s number; the message id comes back', async () => {
  const m = graphMock()
  const t = await B.businessTransport(db, { f: m.f })
  assert.equal(t.key, 'business')
  const file = path.join(dir, 'cv.pdf'); const bytes = Buffer.from('%PDF-1.4 ' + 'x'.repeat(5000)); fs.writeFileSync(file, bytes)
  const id = await t.send('251911223344@c.us', { path: file, name: 'ALEM_CV.pdf', mime: 'application/pdf', asFile: true, caption: 'ALEM BEKELE · EP123' })
  assert.equal(id, 'wamid.ABC')
  assert.match(m.calls[0].url, /\/v22\.0\/105555555555\/media$/); assert.equal(m.calls[0].auth, 'Bearer EAAGsecretTOKEN123')
  const up = m.calls[0].body.get('file'); assert.equal(up.size, bytes.length, 'the same bytes: not resized or recompressed')
  const msg = JSON.parse(m.calls[1].body)
  assert.deepEqual([msg.to, msg.type, msg.document.id, msg.document.filename, msg.document.caption], ['251911223344', 'document', 'MEDIA1', 'ALEM_CV.pdf', 'ALEM BEKELE · EP123'])
  await assert.rejects(t.send('abc', { path: file }), /no WhatsApp number/)
})

test('Meta refuses: its words are shown, a bad token stops the rest of the job', async () => {
  const f = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid OAuth access token', code: 190 } }) })
  const t = await B.businessTransport(db, { f })
  const file = path.join(dir, 'cv2.pdf'); fs.writeFileSync(file, 'x')
  await assert.rejects(t.send('251911223344', { path: file, mime: 'application/pdf' }), (e) => /Invalid OAuth access token/.test(e.message) && e.stop === true)
})

test('the connection test and the hard off', async () => {
  const m = graphMock()
  assert.deepEqual(await B.testConnection(db, { f: m.f }), { ok: true, number: '+251 11 000 0000', name: 'Nuzla Agency' })
  process.env.ADAL_WA_BUSINESS = '0'
  try { assert.equal((await B.publicConfig(db)).enabled, false); await assert.rejects(B.businessTransport(db), /not switched on/) } finally { delete process.env.ADAL_WA_BUSINESS }
})
