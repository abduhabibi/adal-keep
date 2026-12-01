// WhatsApp messages from the PC's page or the phone (2026-12-01): one chat, send, edit and delete your own — through the
// real routes, with a pretend WhatsApp (the same calls whatsapp-web.js answers).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'

process.env.ADAL_WHATSAPP = '0'
const W = await import('../src/services/whatsapp.js')
const { default: router } = await import('../src/routes/whatsapp.js')
const CHAT = '966500000001@c.us'
const chat = { name: 'Agent Riyadh', messages: [] }
let n = 0
const msg = (text, mine) => { const m = { id: { _serialized: `${mine}_${CHAT}_M${++n}` }, body: text, fromMe: mine, timestamp: 1000 + n, type: 'chat', hasMedia: false,
  edit: async (t) => (m.age > 15 ? null : (m.body = t, m)), delete: async (everyone) => { m.deleted = everyone ? 'everyone' : 'me'; chat.messages = chat.messages.filter(x => x !== m) } }; return m }
chat.messages.push(msg('Salam, send me her CV', false))
const client = {
  getChatById: async (id) => { if (id !== CHAT) throw new Error('no chat'); return { name: chat.name, fetchMessages: async ({ limit }) => chat.messages.slice(-limit) } },
  sendMessage: async (id, text) => { const m = msg(text, true); chat.messages.push(m); return m },
  getMessageById: async (id) => chat.messages.find(m => m.id._serialized === id) || null,
}
let base, srv
before(async () => {
  W._setClientForTests('owner', client, { status: 'ready' })
  const app = express(); app.use(express.json()); app.locals.db = null; app.use('/api', router)
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(() => srv?.close())
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json() } }

test('a chat, then send, edit and delete your own message', async () => {
  let r = await call('GET', `/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)
  assert.equal(r.s, 200); assert.equal(r.d.name, 'Agent Riyadh'); assert.deepEqual(r.d.messages.map(m => [m.text, m.mine]), [['Salam, send me her CV', false]])
  r = await call('POST', `/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { text: '  Here it is  ' })
  assert.equal(r.s, 200); assert.equal(r.d.text, 'Here it is'); assert.equal(r.d.mine, true)
  const id = r.d.id
  r = await call('POST', `/whatsapp/messages/${encodeURIComponent(id)}/edit`, { text: 'Here it is, with her video' })
  assert.equal(r.s, 200); assert.equal(r.d.text, 'Here it is, with her video')
  r = await call('POST', `/whatsapp/messages/${encodeURIComponent(id)}/delete`, { everyone: true })
  assert.deepEqual([r.s, r.d.everyone], [200, true])
  r = await call('GET', `/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)
  assert.deepEqual(r.d.messages.map(m => m.text), ['Salam, send me her CV'])
})

test("never: someone else's message, an empty one, an old edit, a wrong chat, or when switched off", async () => {
  const theirs = chat.messages[0].id._serialized
  assert.equal((await call('POST', `/whatsapp/messages/${encodeURIComponent(theirs)}/edit`, { text: 'x' })).s, 403)
  assert.equal((await call('POST', `/whatsapp/messages/${encodeURIComponent(theirs)}/delete`, {})).s, 403)
  assert.equal((await call('POST', `/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { text: '   ' })).s, 400)
  assert.equal((await call('GET', `/whatsapp/chats/${encodeURIComponent('../etc')}/messages`)).s, 400)
  const old = (await call('POST', `/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { text: 'old one' })).d.id
  chat.messages.find(m => m.id._serialized === old).age = 20
  const e = await call('POST', `/whatsapp/messages/${encodeURIComponent(old)}/edit`, { text: 'changed' })
  assert.equal(e.s, 409); assert.match(e.d.error, /15 minutes/)
  assert.equal((await call('POST', `/whatsapp/messages/${encodeURIComponent('true_x@c.us_GONE')}/delete`, {})).s, 404)
  process.env.ADAL_WA_MESSAGES = '0'
  try { assert.equal((await call('GET', `/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)).s, 404) } finally { delete process.env.ADAL_WA_MESSAGES }
})

test('not connected: says where to connect', async () => {
  W._setClientForTests('owner', client, { status: 'disconnected' })
  const r = await call('GET', `/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)
  assert.equal(r.s, 400); assert.match(r.d.error, /not connected/)
  W._setClientForTests('owner', client, { status: 'ready' })
})
