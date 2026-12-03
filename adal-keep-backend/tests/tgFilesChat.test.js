// Files go to the agency's own Telegram channel (its backups'), each row naming where it is; the bot token leaves the
// phones only once the preview on Supabase answers (services/tgStore.js).
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.TELEGRAM_BOT_TOKEN = 'bot-token'; process.env.TELEGRAM_STORAGE_CHAT = '-100shared'
const T = await import('../src/services/tgStore.js')

test('the agency\'s own channel when it has one; Adal\'s storage chat otherwise; off: the storage chat only', async () => {
  T.useAgencyChat(() => '')
  assert.equal(T.tgReady(), true)
  const sent = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, o) => { sent.push(o.body.get('chat_id')); return Response.json({ ok: true, result: { message_id: 55, document: { file_id: 'F1' } } }) }
  try {
    assert.equal(await T.tgPut(Buffer.from('x'), 'a.jpg', Buffer.alloc(32).toString('base64')), 'tg:F1:55')
    T.useAgencyChat(() => '-100nuzla')
    assert.equal(await T.tgPut(Buffer.from('x'), 'a.jpg', Buffer.alloc(32).toString('base64')), 'tg:F1:55:-100nuzla')
    process.env.ADAL_TG_FILES = '0'
    assert.equal(await T.tgPut(Buffer.from('x'), 'a.jpg', Buffer.alloc(32).toString('base64')), 'tg:F1:55')
    delete process.env.ADAL_TG_FILES
    assert.deepEqual(sent, ['-100shared', '-100nuzla', '-100shared'])
  } finally { globalThis.fetch = real; T.useAgencyChat(null) }
  assert.deepEqual(T.tgParts('tg:F1:55:-100nuzla'), { fileId: 'F1', msg: 55, chat: '-100nuzla' })
  assert.deepEqual(T.tgParts('tg:F1:55'), { fileId: 'F1', msg: 55, chat: '-100shared' })
})

test('the token stays with the phones until the preview answers, then never again', async () => {
  T._resetPreviewSeen()
  const no = async () => new Response('', { status: 404 })
  assert.equal(await T.previewAnswers('https://sb.test', { get: no }), false)
  T._resetPreviewSeen()
  const yes = async (u, o) => { assert.match(u, /functions\/v1\/tg-file\?ping=1$/); return Response.json({ adal_tg_file: 1 }) }
  assert.equal(await T.previewAnswers('https://sb.test', { get: yes }), true)
  assert.equal(await T.previewAnswers('https://sb.test', { get: no }), true, 'looked at again only after an hour')
  process.env.ADAL_TG_FILES = '0'
  try { assert.equal(await T.previewAnswers('https://sb.test', { get: yes }), false) } finally { delete process.env.ADAL_TG_FILES }
})
