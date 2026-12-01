// Send profiles on WhatsApp (the owner, 2026-12-01): through the real routes, with a pretend WhatsApp (the same calls
// whatsapp-web.js answers) — never a real number. Only on Send; originals as files; several girls one after the other;
// her day-by-day record; not connected said plainly; off with ADAL_WA_SEND_PROFILE=0.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knexLib from 'knex'

process.env.ADAL_WHATSAPP = '0'
process.env.ADAL_WA_PROFILE_GAP_MS = '20'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-waprofile-'))
const W = await import('../src/services/whatsapp.js')
const P = await import('../src/services/waProfile.js')
const { default: router } = await import('../src/routes/whatsapp.js')
const { default: autoRouter } = await import('../src/routes/automations.js')
const db = knexLib({ client: 'sqlite3', connection: { filename: path.join(dir, 'db.sqlite') }, useNullAsDefault: true })
const CHAT = '966500000001@c.us'
const sent = []
const client = {
  pupPage: { evaluate: async () => [{ id: CHAT, server: 'c.us', name: 'Agent Riyadh', at: 5 }, { id: '1203@g.us', server: 'g.us', name: 'Office group', at: 9 }] },
  sendMessage: async (id, body, opts = {}) => { sent.push({ id, body, opts, at: Date.now() }); return { id: { _serialized: `true_${id}_M${sent.length}` } } },
  getNumberId: async (digits) => ({ _serialized: `${digits}@c.us` }),
}
let base, srv
const photo = path.join(dir, 'photo-original.jpg'), pass = path.join(dir, 'passport.jpg')
before(async () => {
  fs.writeFileSync(photo, Buffer.alloc(3 * 1024 * 1024, 7))   // 3 MB: it must go as it is
  fs.writeFileSync(pass, Buffer.alloc(1000, 3))
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('date_of_birth'); t.string('religion'); t.string('work_experience'); t.string('experience_country'); t.integer('salary'); t.string('passport_number'); t.string('musaned_stage'); t.string('contract_checked_at') })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('path'); t.string('original_name'); t.integer('size'); t.string('mimetype') })
  await db.schema.createTable('brokers', t => { t.increments('id'); t.string('name'); t.string('contact1'); t.string('contact2') })
  await db.schema.createTable('cv_templates', t => { t.increments('id'); t.string('name'); t.integer('is_active') })
  await db.schema.createTable('generated_cvs', t => { t.increments('id'); t.integer('profile_id'); t.integer('template_id'); t.string('pdf_path'); t.string('created_at') })
  await db.schema.createTable('profile_days', t => { t.increments('id'); t.integer('profile_id'); t.string('day'); t.text('data'); t.string('updated_at') })
  await (await import('../src/migrations/072_wa_profile_sends.js')).up(db)
  await db('profiles').insert([
    { id: 1, full_name: 'Amina Ali', date_of_birth: '1998-03-10', religion: 'Muslim', work_experience: 'Have experience', experience_country: 'Saudi Arabia', salary: 1000 },
    { id: 2, full_name: 'Sara Bekele', religion: 'Christian', work_experience: 'No experience' },
  ])
  await db('profile_fields').insert([{ id: 10, profile_id: 1, name: 'Photo' }, { id: 11, profile_id: 1, name: 'Passport' }, { id: 12, profile_id: 2, name: 'Photo' }])
  await db('files').insert([{ profile_field_id: 10, path: photo, original_name: 'Amina photo.jpg' }, { profile_field_id: 11, path: pass, original_name: 'Amina passport.jpg' }, { profile_field_id: 12, path: photo, original_name: 'Sara photo.jpg' }])
  await db('brokers').insert({ id: 3, name: 'Broker Hassan', contact1: '+251 911 223344' })
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router); app.use('/api', autoRouter)
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(async () => { srv?.close(); await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json() } }
const done = async () => { for (let i = 0; i < 200; i++) { const r = await call('GET', '/whatsapp/send-profile'); if (!r.d.running) return r.d; await new Promise(ok => setTimeout(ok, 20)) } throw new Error('never finished') }

test('WhatsApp not connected: said plainly, nothing sent', async () => {
  W._setClientForTests('owner', null, { status: 'disconnected' })
  let r = await call('GET', '/whatsapp/send-profile/chats')
  assert.equal(r.s, 200); assert.equal(r.d.connected, false); assert.match(r.d.why, /not connected/)
  assert.deepEqual(r.d.brokers.map(b => b.name), ['Broker Hassan'], 'brokers are still listed')
  r = await call('POST', '/whatsapp/send-profile', { profile_ids: [1], to: { chat_id: CHAT }, items: ['text'] })
  assert.equal(r.s, 400); assert.match(r.d.error, /not connected/)
  assert.equal(sent.length, 0)
})

test('the pick list: brokers first, then recent chats; her items with CV + text ticked by default and the text as it reads', async () => {
  W._setClientForTests('owner', client, { status: 'ready' })
  let r = await call('GET', '/whatsapp/send-profile/chats')
  assert.equal(r.d.connected, true)
  assert.deepEqual([r.d.brokers[0].name, r.d.chats.map(c => c.name)], ['Broker Hassan', ['Office group', 'Agent Riyadh']])
  r = await call('GET', '/profiles/1/whatsapp/items')
  assert.deepEqual(r.d.default, ['cv', 'text'])
  const has = Object.fromEntries(r.d.items.map(i => [i.key, i.has]))
  assert.deepEqual(has, { cv: false, photo: true, full_body: false, passport: true, text: true })
  const text = r.d.items.find(i => i.key === 'text').text
  assert.match(text, /^Amina Ali\nAge: \d+\nReligion: Muslim\nExperience: Experienced \(Saudi Arabia\)\nSalary: 1000$/)
  assert.equal(sent.length, 0, 'looking sends nothing')
})

test('Send: her photo and passport as the original files (documents), the text on the first, recorded in her day-by-day record', async () => {
  const r = await call('POST', '/whatsapp/send-profile', { profile_ids: [1], to: { chat_id: CHAT, name: 'Agent Riyadh' }, items: ['photo', 'passport', 'text'] })
  assert.equal(r.s, 200); assert.equal(r.d.started, true)
  const job = await done()
  assert.deepEqual(job.results.map(x => [x.name, x.ok]), [['Amina Ali', true]])
  assert.equal(sent.length, 2)
  assert.ok(sent.every(m => m.id === CHAT && m.opts.sendMediaAsDocument === true), 'files, so WhatsApp does not recompress them')
  assert.equal(sent[0].body.filename, 'Amina photo.jpg')
  assert.equal(Buffer.from(sent[0].body.data, 'base64').length, 3 * 1024 * 1024, 'the photo goes byte for byte')
  assert.match(sent[0].opts.caption, /^Amina Ali/); assert.equal(sent[1].opts.caption, '')
  const days = await call('GET', '/profiles/1/days')
  assert.equal(days.s, 200, JSON.stringify(days.d))
  const lines = days.d.days.flatMap(d => d.changes || [])
  assert.ok(lines.some(l => /^Photo, Passport sent to Agent Riyadh on WhatsApp, \d\d:\d\d$/.test(l)), JSON.stringify(lines))
})

test('several girls to a broker: one after the other, each her own message; a girl with nothing to send is said, not skipped quietly', async () => {
  sent.length = 0
  const r = await call('POST', '/whatsapp/send-profile', { profile_ids: [1, 2], to: { chat_id: 'broker:3' }, items: ['photo', 'text'] })
  assert.equal(r.d.to, 'Broker Hassan')
  const job = await done()
  assert.deepEqual(job.results.map(x => x.ok), [true, true])
  assert.deepEqual(sent.map(m => m.id), ['251911223344@c.us', '251911223344@c.us'])
  assert.deepEqual(sent.map(m => m.opts.caption.split('\n')[0]), ['Amina Ali', 'Sara Bekele'])
  sent.length = 0
  await call('POST', '/whatsapp/send-profile', { profile_ids: [2], to: { chat_id: CHAT }, items: ['passport'] })
  const j2 = await done()
  assert.equal(j2.results[0].ok, false); assert.match(j2.results[0].error, /Nothing to send/)
  assert.equal(sent.length, 0)
})

test('her CV: the PDF of the design last made for her, at full size, as a document named after her and the design', async () => {
  // Her CV as made (Create CV): kept in data/SafeStorage like the real ones; the file is taken as it is.
  const safe = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'SafeStorage')
  fs.mkdirSync(safe, { recursive: true })
  const pdf = path.join(safe, `test-waprofile-${process.pid}.pdf`)
  const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2 * 1024 * 1024, 1), Buffer.from('\n%%EOF')])   // 2 MB: never shrunk
  fs.writeFileSync(pdf, bytes)
  try {
    await db('cv_templates').insert([{ id: 1, name: 'Plain', is_active: 1 }, { id: 2, name: 'Gold Classic', is_active: 1 }])
    await db('generated_cvs').insert({ profile_id: 1, template_id: 2, pdf_path: pdf, created_at: new Date().toISOString() })
    let r = await call('GET', '/profiles/1/whatsapp/items')
    assert.equal(r.d.items.find(i => i.key === 'cv').has, true)
    sent.length = 0
    r = await call('POST', '/whatsapp/send-profile', { profile_ids: [1], to: { chat_id: CHAT, name: 'Agent Riyadh' }, items: ['cv', 'text'] })
    const job = await done()
    assert.deepEqual(job.results.map(x => [x.ok, x.sent]), [[true, ['CV', 'text']]], JSON.stringify(job))
    assert.equal(sent.length, 1, 'one message: the CV with her text')
    const m = sent[0]
    assert.equal(m.opts.sendMediaAsDocument, true)
    assert.equal(m.body.filename, 'Amina_Ali_Gold_Classic.pdf', 'her name and the design she was made with (not the first template)')
    assert.equal(m.body.mimetype, 'application/pdf')
    assert.ok(Buffer.from(m.body.data, 'base64').equals(bytes), 'the PDF byte for byte, full size')
    assert.match(m.opts.caption, /^Amina Ali\nAge: \d+/)
    const days = await call('GET', '/profiles/1/days')
    assert.ok(days.d.days.flatMap(d => d.changes || []).some(l => /^CV sent to Agent Riyadh on WhatsApp, \d\d:\d\d$/.test(l)))
  } finally { fs.rmSync(pdf, { force: true }) }
})

test('several girls from the list: one message each, in order, the gap between them, a record line for each girl', async () => {
  sent.length = 0
  process.env.ADAL_WA_PROFILE_GAP_MS = '300'
  const t0 = Date.now()
  try {
    await call('POST', '/whatsapp/send-profile', { profile_ids: [2, 1], to: { chat_id: CHAT, name: 'Agent Riyadh' }, items: ['photo', 'text'] })
    const job = await done()
    assert.deepEqual(job.results.map(x => [x.name, x.ok]), [['Sara Bekele', true], ['Amina Ali', true]])
  } finally { process.env.ADAL_WA_PROFILE_GAP_MS = '20' }
  assert.equal(sent.length, 2, 'one message each (her photo with her text)')
  assert.deepEqual(sent.map(m => m.opts.caption.split('\n')[0]), ['Sara Bekele', 'Amina Ali'])
  assert.ok(sent[1].at - sent[0].at >= 280, `a gap between the girls (${sent[1].at - sent[0].at} ms)`)
  assert.ok(Date.now() - t0 >= 280)
  for (const id of [1, 2]) {
    const days = await call('GET', `/profiles/${id}/days`)
    const lines = days.d.days.flatMap(d => d.changes || []).filter(l => /^Photo sent to Agent Riyadh on WhatsApp/.test(l))
    assert.ok(lines.length >= 1, `girl ${id}: ${JSON.stringify(days.d.days)}`)
  }
})

test('switched off (ADAL_WA_SEND_PROFILE=0): no list, no send', async () => {
  process.env.ADAL_WA_SEND_PROFILE = '0'
  try {
    assert.equal((await call('GET', '/whatsapp/send-profile/on')).d.on, false)
    assert.equal((await call('GET', '/whatsapp/send-profile/chats')).s, 404)
    assert.equal((await call('POST', '/whatsapp/send-profile', { profile_ids: [1], to: { chat_id: CHAT }, items: ['text'] })).s, 404)
  } finally { delete process.env.ADAL_WA_SEND_PROFILE }
})
