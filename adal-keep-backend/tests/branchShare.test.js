// Branches linked with one password; a profile shared with one click arrives complete (text, documents, photos byte
// for byte). Two agencies' databases here, a stand-in Telegram (a local server) and a stand-in Supabase (the SQL's
// rules in memory; the SQL itself: branchShareSql.test.js). Nothing is sent anywhere.
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'os'
import path from 'path'
import fs from 'fs'
import http from 'http'
import crypto from 'crypto'
import knex from 'knex'
import { fileURLToPath } from 'url'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-share-'))
const SAFE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'SafeStorage')
const safeBefore = new Set(fs.existsSync(SAFE) ? fs.readdirSync(SAFE) : [])

// ── A stand-in Telegram: sendDocument keeps the bytes, getFile + /file/ give them back ──
const stored = new Map()
let sentTo = []
const tgServer = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  const reply = (result) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, result })) }
  if (req.url.endsWith('/sendDocument')) {
    const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData()
    const id = `f${stored.size + 1}`
    stored.set(id, Buffer.from(await form.get('document').arrayBuffer()))
    sentTo.push(form.get('chat_id'))
    return reply({ document: { file_id: id } })
  }
  if (req.url.endsWith('/getFile')) return reply({ file_path: `docs/${JSON.parse(body).file_id}` })
  const m = req.url.match(/\/file\/bot[^/]+\/docs\/(\w+)$/)
  if (m && stored.has(m[1])) return res.end(stored.get(m[1]))
  res.statusCode = 404; res.end('{"ok":false}')
})
await new Promise(r => tgServer.listen(0, '127.0.0.1', r))
process.env.ADAL_TELEGRAM_API = `http://127.0.0.1:${tgServer.address().port}`
process.env.TELEGRAM_BOT_TOKEN = 'test-bot'
process.env.ADAL_BRANCH_PIECE = String(64 * 1024)   // (several pieces, as a large profile would be)

const bs = await import('../src/services/branchShare.js')

// ── A stand-in Supabase: the two agencies, the rules of keep-branch-share.sql ──
const cloud = { codes: new Map(), pairs: [], mail: [], names: { A: 'Addis branch', B: 'Dubai branch', C: 'Riyadh branch' } }
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const rpcAs = (me) => async (name, b) => {
  if (name === 'keep_branch_code') { cloud.codes.set(b.p_hash, { agency: me }); return 'tomorrow' }
  if (name === 'keep_branch_join') {
    const c = cloud.codes.get(b.p_hash)
    if (!c || c.used) return { error: 'That link password is wrong, used or older than a day.' }
    if (c.agency === me) return { error: 'That is your own link password: give it to the other branch.' }
    c.used = true
    cloud.pairs.push({ a: me, b: c.agency, h: b.p_hash }, { a: c.agency, b: me, h: b.p_hash })
    return { agency: c.agency, name: cloud.names[c.agency] }
  }
  if (name === 'keep_branch_list') return cloud.pairs.filter(p => p.a === me).map(p => ({ other_id: p.b, name: cloud.names[p.b], code_hash: p.h, made_at: 'now' }))
  if (name === 'keep_branch_unlink') { cloud.pairs = cloud.pairs.filter(p => !((p.a === me && p.b === b.p_other) || (p.b === me && p.a === b.p_other))); return null }
  if (name === 'keep_branch_send') {
    if (!cloud.pairs.some(p => p.a === me && p.b === b.p_to)) throw new Error('Not linked with that branch.')
    cloud.mail.push({ id: `m${cloud.mail.length + 1}`, from_agency: me, to_agency: b.p_to, name: b.p_name, pieces: b.p_pieces, bytes: b.p_bytes })
    return 'id'
  }
  if (name === 'keep_branch_inbox') return cloud.mail.filter(m => m.to_agency === me && !m.taken && cloud.pairs.some(p => p.a === me && p.b === m.from_agency)).map(m => ({ ...m, from_name: cloud.names[m.from_agency] }))
  if (name === 'keep_branch_taken') { const m = cloud.mail.find(x => x.id === b.p_id && x.to_agency === me); if (m) m.taken = true; return null }
  throw new Error(`no ${name}`)
}

async function agencyDb(name) {
  const db = knex({ client: 'sqlite3', connection: { filename: path.join(tmp, `${name}.sqlite`) }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('brokers', t => { t.increments('id'); t.string('name'); t.string('address'); t.string('contact1'); t.string('contact2'); t.string('notes'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('profiles', t => {
    t.increments('id'); t.string('full_name'); t.string('passport_number'); t.string('phone_number'); t.string('religion'); t.integer('broker_id')
    t.string('photo_path'); t.string('full_body_photo_path'); t.string('passport_file'); t.string('created_at'); t.string('updated_at')
  })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.integer('field_template_id'); t.string('name'); t.string('data_type'); t.boolean('is_permanent'); t.text('value_text'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('original_name'); t.string('path'); t.string('mimetype'); t.integer('size'); t.string('content_hash'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('notifications', t => { t.increments('id'); t.integer('company_id'); t.string('type'); t.string('title'); t.text('body'); t.string('created_day'); t.string('created_at'); t.string('updated_at') })
  return db
}
const A = await agencyDb('a'), B = await agencyDb('b')
const rpcA = rpcAs('A'), rpcB = rpcAs('B')

// Her profile at branch A: text, two documents, a photo and a full-body photo (large and random: never made smaller).
const bytes = (n) => crypto.randomBytes(n)
const write = (name, buf) => { const p = path.join(tmp, name); fs.writeFileSync(p, buf); return p }
const photo = bytes(150 * 1024), body = bytes(90 * 1024), passport = bytes(40 * 1024), medical = bytes(30 * 1024)
const [brokerId] = await A('brokers').insert({ name: 'Hawa Broker' })
const [herId] = await A('profiles').insert({ full_name: 'Amina Tesfaye', passport_number: 'EP1234567', phone_number: '0911', religion: 'Muslim', broker_id: brokerId,
  photo_path: write('photo.jpg', photo), full_body_photo_path: write('body.jpg', body), created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' })
const [f1] = await A('profile_fields').insert({ profile_id: herId, name: 'Passport', data_type: 'file', value_text: null })
const [f2] = await A('profile_fields').insert({ profile_id: herId, name: 'Height', data_type: 'text', value_text: '160' })
const [f3] = await A('profile_fields').insert({ profile_id: herId, name: 'Medical', data_type: 'file' })
await A('files').insert({ profile_field_id: f1, original_name: 'passport.pdf', path: write('passport.pdf', passport), mimetype: 'application/pdf', size: passport.length })
await A('files').insert({ profile_field_id: f3, original_name: 'medical.pdf', path: write('medical.pdf', medical), mimetype: 'application/pdf', size: medical.length })
await A('profiles').insert({ full_name: 'Someone Else', passport_number: 'EP0000001' })   // (not shared)

test.after(async () => {
  await A.destroy(); await B.destroy(); tgServer.close()
  for (const f of fs.existsSync(SAFE) ? fs.readdirSync(SAFE) : []) if (!safeBefore.has(f)) fs.rmSync(path.join(SAFE, f), { force: true })
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('one link password links the two branches, both ways, with the same key', async () => {
  const { code } = await bs.makeCode(A, rpcA)
  assert.match(code, /^LINK-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.ok(![...cloud.codes.keys()].some(h => h.includes(code)), 'only its hash goes online')
  await assert.rejects(bs.joinCode(A, rpcA, code), /your own link password/)
  await assert.rejects(bs.joinCode(B, rpcB, 'LINK-AAAA-BBBB-CCCC-DDDD'), /wrong, used/)
  assert.deepEqual(await bs.joinCode(B, rpcB, code.toLowerCase().replace(/-/g, ' ')), { id: 'A', name: 'Addis branch' })   // (typed any way)
  const la = await bs.links(A, rpcA), lb = await bs.links(B, rpcB)
  assert.deepEqual(la.map(l => [l.id, l.name, l.ready]), [['B', 'Dubai branch', true]])
  assert.deepEqual(lb.map(l => [l.id, l.name, l.ready]), [['A', 'Addis branch', true]])
  const key = async (db, other) => JSON.parse((await db('settings').where({ key: 'branch_keys' }).first()).value)[other]
  assert.equal(await key(A, 'B'), await key(B, 'A'))
  assert.equal(JSON.parse((await A('settings').where({ key: 'branch_codes' }).first()).value)[sha(bs.cleanCode(code))], undefined, 'the password is not kept once linked')
  await assert.rejects(bs.joinCode(B, rpcB, code), /wrong, used/)   // (once)
})

test('a shared profile arrives complete: text, documents and photos byte for byte', async () => {
  sentTo = []
  const r = await bs.shareProfile(A, rpcA, { profileId: herId, to: 'B', chat: '-100agencyA' })
  assert.equal(r.name, 'Amina Tesfaye')
  assert.ok(r.pieces > 1)
  assert.ok(sentTo.every(c => c === '-100agencyA'), "only to the sender's own channel")
  // What Telegram holds is locked: none of her bytes or her name in it.
  const held = Buffer.concat([...stored.values()])
  assert.equal(held.indexOf(photo.subarray(0, 64)), -1)
  assert.equal(held.indexOf(Buffer.from('Amina')), -1)

  const took = await bs.receiveRound(B, rpcB)
  assert.equal(took.length, 1)
  assert.equal(took[0].from, 'Addis branch')
  const her = await B('profiles').where({ passport_number: 'EP1234567' }).first()
  assert.equal(her.full_name, 'Amina Tesfaye'); assert.equal(her.religion, 'Muslim'); assert.equal(her.phone_number, '0911')
  assert.equal((await B('brokers').where({ id: her.broker_id }).first()).name, 'Hawa Broker')
  assert.equal(await B('profiles').where({ passport_number: 'EP0000001' }).first(), undefined, 'only her')
  const { storedPath } = await import('../src/services/trash.js')
  assert.ok(fs.readFileSync(storedPath(her.photo_path)).equals(photo))
  assert.ok(fs.readFileSync(storedPath(her.full_body_photo_path)).equals(body))
  const fields = await B('profile_fields').where({ profile_id: her.id })
  assert.equal(fields.find(f => f.name === 'Height').value_text, '160')
  const docs = await B('files').whereIn('profile_field_id', fields.map(f => f.id))
  assert.ok(fs.readFileSync(storedPath(docs.find(d => d.original_name === 'passport.pdf').path)).equals(passport))
  assert.ok(fs.readFileSync(storedPath(docs.find(d => d.original_name === 'medical.pdf').path)).equals(medical))
  assert.equal(cloud.mail[0].taken, true)
  assert.match((await B('notifications').first()).title, /Amina Tesfaye came from Addis branch/)
  assert.deepEqual(await bs.receiveRound(B, rpcB), [], 'taken once')
})

test('shared again: matched by passport, nothing twice, nothing overwritten', async () => {
  await B('profiles').where({ passport_number: 'EP1234567' }).update({ phone_number: '0922' })
  await bs.shareProfile(A, rpcA, { profileId: herId, to: 'B', chat: '-100agencyA' })
  const [t] = await bs.receiveRound(B, rpcB)
  assert.equal(t.added, 0); assert.equal(t.documents, 0); assert.equal(t.same, 2)
  assert.equal(await B('profiles').where({ passport_number: 'EP1234567' }).count('* as n').first().then(r => r.n), 1)
  assert.equal((await B('profiles').where({ passport_number: 'EP1234567' }).first()).phone_number, '0922')
})

test('several girls to several branches with one Send: 3 girls to 2 branches, no duplicates on a resend', async () => {
  const C = await agencyDb('c'), rpcC = rpcAs('C')
  try {
    const { code } = await bs.makeCode(A, rpcA)
    await bs.joinCode(C, rpcC, code)
    const third = bytes(70 * 1024)
    const [g3] = await A('profiles').insert({ full_name: 'Sara Bekele', passport_number: 'EP7654321', photo_path: write('sara.jpg', third) })
    const girls = [herId, (await A('profiles').where({ passport_number: 'EP0000001' }).first()).id, g3]
    const count = async (db) => ({
      profiles: Number((await db('profiles').count('* as n').first()).n),
      files: Number((await db('files').count('* as n').first()).n),
    })
    for (let round = 1; round <= 2; round++) {
      const { total } = bs.shareMany(A, rpcA, { profileIds: girls, to: ['B', 'C'], chat: '-100agencyA' })
      assert.equal(total, 6)
      assert.throws(() => bs.shareMany(A, rpcA, { profileIds: girls, to: ['B'], chat: '-100agencyA' }), /Still sending/)
      await bs.sendJob.promise
      assert.deepEqual([bs.sendJob.done, bs.sendJob.sent.length, bs.sendJob.errors], [6, 6, []])
      await bs.receiveRound(B, rpcB); await bs.receiveRound(C, rpcC)
      assert.deepEqual(await count(B), { profiles: 3, files: 2 }, `B, round ${round}`)   // (Amina was there already: still one of her)
      assert.deepEqual(await count(C), { profiles: 3, files: 2 }, `C, round ${round}`)
    }
    const { storedPath } = await import('../src/services/trash.js')
    const sara = await C('profiles').where({ passport_number: 'EP7654321' }).first()
    assert.ok(fs.readFileSync(storedPath(sara.photo_path)).equals(third))
    // "Sent to <branch>" on each girl's record.
    for (const g of girls) assert.deepEqual((await bs.sentOf(A, g, { B: 'Dubai branch', C: 'Riyadh branch' })).map(x => x.name).sort(), ['Dubai branch', 'Riyadh branch'])
    assert.throws(() => bs.shareMany(A, rpcA, { profileIds: [], to: ['B'] }), /at least one/)
  } finally { await bs.unlink(A, rpcA, 'C'); await C.destroy() }
})

test('a wrong key never takes anything in; unlinked, nothing more goes', async () => {
  const locked = bs.lockWith(bs.keyOf('LINK-AAAA-AAAA-AAAA-AAAA'), Buffer.from('x'))
  assert.throws(() => bs.openWith(bs.keyOf('LINK-BBBB-BBBB-BBBB-BBBB'), locked))
  await bs.unlink(A, rpcA, 'B')
  assert.deepEqual(await bs.links(B, rpcB), [])
  await assert.rejects(bs.shareProfile(A, rpcA, { profileId: herId, to: 'B', chat: '-100agencyA' }), /Not linked/)
})

test('off switch: ADAL_BRANCH_SHARE=0', async () => {
  process.env.ADAL_BRANCH_SHARE = '0'
  try {
    assert.equal(bs.branchShareOn(), false)
    const express = (await import('express')).default
    const app = express(); app.locals.db = A; app.use(express.json()); app.use('/api', (await import('../src/routes/branchShare.js')).default)
    const srv = app.listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r))
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/branch-share`)
    srv.close()
    assert.equal(r.status, 404)
  } finally { delete process.env.ADAL_BRANCH_SHARE }
})
