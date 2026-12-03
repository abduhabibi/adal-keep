// Supabase keeps text and numbers, the files live in Telegram (tgFilesMove.mjs): a file in storage is deleted only once
// that exact file is proven in Telegram (downloaded again: same size and SHA-256); everything else stays.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { moveAll } from '../tgFilesMove.mjs'
import { encrypt } from '../../adal-keep-backend/src/services/tgStore.js'

const A = '22d73fd8-cec1-4114-b867-a6baad17485a', B = 'd09a3758-a29f-4583-b027-a45981c2e441'
const KEY = crypto.randomBytes(32).toString('base64')
function world() {
  const w = {
    storage: new Map([
      [`${A}/7/101-passport.pdf`, crypto.randomBytes(5000)],
      [`${A}/7/102-photo.jpg`, crypto.randomBytes(3_000_000)],          // full quality: comes back the same
      [`${A}/7/103-old.jpg`, crypto.randomBytes(800)],                  // its Telegram copy is another (lighter) one
      [`${A}/_support/logs/x/log.txt.gz`, Buffer.from('log')],          // not a profile document: stays
      [`${B}/12/5-orphan.jpg`, crypto.randomBytes(2000)],                // an old account: no key, no rows
    ]),
    secrets: new Map([[A, KEY]]), meta: new Map(), rows: new Map(), tg: new Map(), sentTo: [], log: [], deleted: [],
  }
  w.rows.set(`${A}:101`, { id: 101, object: `${A}/7/101-passport.pdf` })
  w.rows.set(`${A}:102`, { id: 102, object: `${A}/7/102-photo.jpg` })
  w.tg.set('OLD', encrypt(Buffer.from('a lighter copy'), KEY)); w.rows.set(`${A}:103`, { id: 103, object: 'tg:OLD:9' })
  w.meta.set(`${A}:/_backup`, { channel: { id: '-100nuzla' } })
  let n = 0
  w.deps = {
    sharedChat: '-100shared', log: (l) => w.log.push(l),
    storage: { list: async () => [...w.storage].map(([path, b]) => ({ path, size: b.length })), get: async (p) => w.storage.get(p), del: async (p) => { w.deleted.push(p); w.storage.delete(p) } },
    tg: { send: async (chat, buf) => { w.sentTo.push(chat); const id = `F${++n}`; w.tg.set(id, w.corrupt ? Buffer.concat([buf.subarray(0, 40), Buffer.from('x'), buf.subarray(41)]) : buf); return { file_id: id, message_id: 100 + n } }, fetch: async (id) => { if (!w.tg.has(id)) throw new Error('gone'); return w.tg.get(id) } },
    rest: async (m, p, body) => {
      const ag = /agency_id=eq\.([0-9a-f-]+)/.exec(p)?.[1]
      if (m === 'GET' && p.startsWith('keep_secrets')) return w.secrets.has(ag) ? [{ file_key: w.secrets.get(ag) }] : []
      if (m === 'POST' && p === 'keep_secrets') { if (body.agency_id === B && w.goneUser) throw new Error('409 23503 not present in table users'); w.secrets.set(body.agency_id, body.file_key); return null }
      if (m === 'GET' && p.startsWith('keep_meta')) return w.meta.has(`${ag}:/_backup`) ? [{ data: w.meta.get(`${ag}:/_backup`) }] : []
      if (m === 'POST' && p.startsWith('keep_meta')) { for (const r of body) w.meta.set(`${r.agency_id}:${r.key}`, r.data); return null }
      if (m === 'GET' && p.startsWith('keep_files')) return [...w.rows].filter(([k]) => k.startsWith(ag)).map(([, r]) => r)
      if (m === 'PATCH' && p.startsWith('keep_files')) { const id = /&id=eq\.(\d+)/.exec(p)[1]; w.rows.get(`${ag}:${id}`).object = body.object; return null }
      throw new Error(`${m} ${p}`)
    },
  }
  return w
}

test('every profile document goes to Telegram, is proven there, then leaves storage; a small row says where', async () => {
  const w = world()
  const before = new Map(w.storage)
  const r = await moveAll(w.deps)
  assert.deepEqual(r.failed, [])
  assert.deepEqual(w.deleted.sort(), [`${A}/7/101-passport.pdf`, `${A}/7/102-photo.jpg`, `${A}/7/103-old.jpg`, `${B}/12/5-orphan.jpg`].sort())
  assert.deepEqual([...w.storage.keys()], [`${A}/_support/logs/x/log.txt.gz`], 'not a document: stays')
  assert.deepEqual(r.skipped.map(s => s.why), ['not a profile document'])
  // The agency's own channel; the old account (no channel) Adal's storage chat, with a key made for it.
  assert.deepEqual(w.sentTo, ['-100nuzla', '-100nuzla', '-100nuzla', '-100shared'])
  assert.ok(w.secrets.has(B))
  // Rows: its keep_files row now names Telegram (with the channel); the one naming another copy is left as it is.
  assert.match(w.rows.get(`${A}:101`).object, /^tg:F\d+:\d+:-100nuzla$/)
  assert.equal(w.rows.get(`${A}:103`).object, 'tg:OLD:9')
  const small = w.meta.get(`${A}:/_tg/7/102-photo.jpg`)
  assert.equal(small.size, 3_000_000); assert.equal(small.chat, '-100nuzla')
  assert.equal(small.sha256, crypto.createHash('sha256').update(before.get(`${A}/7/102-photo.jpg`)).digest('hex'))
  assert.ok(w.meta.has(`${B}:/_tg/12/5-orphan.jpg`))
  assert.equal(w.log.length, 4)
  assert.equal(r.bytes, 5000 + 3_000_000 + 800 + 2000)
})

test('a copy that does not read back the same: nothing deleted; already proven: not sent twice', async () => {
  const w = world(); w.corrupt = true
  const r = await moveAll(w.deps)
  assert.equal(w.deleted.length, 0)
  assert.equal(r.failed.length, 4)
  assert.match(r.failed[0].why, /not the same|unable to authenticate|Unsupported state/)
  // A file whose Telegram copy is exactly it: verified, not sent again.
  const w2 = world()
  const exact = w2.storage.get(`${A}/7/101-passport.pdf`)
  w2.tg.set('SAME', encrypt(exact, KEY)); w2.rows.get(`${A}:101`).object = 'tg:SAME:7'
  const r2 = await moveAll(w2.deps, { agencies: [A] })
  assert.equal(r2.verified, 1)
  assert.equal(w2.sentTo.length, 2)
  assert.ok(w2.deleted.includes(`${A}/7/101-passport.pdf`))
})

test('stops by itself after its minutes and goes on next time; dry run changes nothing; off switch', async () => {
  const w = world()
  let t = 0
  const r = await moveAll({ ...w.deps, now: () => (t += 40_000) }, { minutes: 1 })
  assert.ok(r.left > 0 && w.deleted.length < 4)
  await moveAll(w.deps)
  assert.equal(w.storage.size, 1)
  const d = world()
  const dr = await moveAll(d.deps, { dryRun: true })
  assert.equal(d.deleted.length, 0); assert.equal(dr.moved, 4); assert.equal(d.sentTo.length, 0)
  process.env.ADAL_TG_FILES = '0'
  try { assert.equal((await moveAll(world().deps)).off, true) } finally { delete process.env.ADAL_TG_FILES }
})

test('an account whose sign-in is gone: Adal\'s own account keeps the key and the rows', async () => {
  const w = world(); w.goneUser = true
  const r = await moveAll({ ...w.deps, owner: 'adal0000-0000-0000-0000-000000000000' })
  assert.deepEqual(r.failed, [])
  assert.ok(w.deleted.includes(`${B}/12/5-orphan.jpg`))
  assert.ok(w.meta.has(`adal0000-0000-0000-0000-000000000000:/_tg/${B}/12/5-orphan.jpg`))
  assert.ok(!w.secrets.has(B))
  const w2 = world(); w2.goneUser = true
  const r2 = await moveAll(w2.deps)   // (no owner given: not moved, not deleted)
  assert.equal(r2.failed.length, 1); assert.ok(!w2.deleted.includes(`${B}/12/5-orphan.jpg`))
})
