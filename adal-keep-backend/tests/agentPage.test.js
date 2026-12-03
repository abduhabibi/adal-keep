// The agent page: the PC makes a private link and puts the girls online (photos exactly as stored), the agent's two answers come back as one task each.
// A mock Supabase (the same rules as keep-agent-page.sql: the secret's SHA-256, an end time, revoked) and a mock storage; a real in-memory database.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import knex from 'knex'
import { makeLink, listLinks, revokeLink, pullChoices, hashOf, agentPageOn } from '../src/services/agentPage.js'

const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentpage-'))
after(async () => { await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at') })
await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('date_of_birth'); t.string('religion'); t.string('work_experience'); t.string('passport_number'); t.string('phone_number'); t.string('photo_path'); t.string('full_body_photo_path') })
await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('path') })

// the photo exactly as stored: a "big" file with known bytes
const photo = path.join(dir, 'p1.jpg'), body = crypto.randomBytes(300_000); fs.writeFileSync(photo, body)
const cv = path.join(dir, 'cv1.pdf'); fs.writeFileSync(cv, '%PDF-1.4 cv')
const files = { exportPhotoPath: async (d, id, col) => (col === 'photo_path' ? photo : null), exportFilePath: async () => cv }

// the mock Supabase (what the SQL does)
function supabase() {
  const links = new Map(), items = new Map(), choices = []
  const rpc = async (name, b) => ({
    keep_agent_link_make: () => { links.set(b.p_hash, { agent: b.p_agent, title: b.p_title, until: new Date(Date.now() + b.p_hours * 3600e3), revoked: false }); return links.get(b.p_hash).until.toISOString() },
    keep_agent_items_put: () => { items.set(b.p_hash, b.p_items.map((i, n) => ({ ...i, id: `item-${n}` }))); return b.p_items.length },
    keep_agent_revoke: () => { links.get(b.p_hash).revoked = true },
    keep_agent_choices_since: () => choices.filter(c => c.id > (b.p_after || 0)),
  }[name]())
  const view = (token) => { const h = crypto.createHash('sha256').update(token).digest('hex'), l = links.get(h); if (!l || l.revoked || l.until < new Date()) return null; return { title: l.title, items: items.get(h) } }
  const choose = (token, item, choice) => { const h = crypto.createHash('sha256').update(token).digest('hex'), l = links.get(h); if (!l || l.revoked || l.until < new Date()) return false; const it = (items.get(h) || []).find(i => i.id === item); if (!it) return false; choices.push({ id: choices.length + 1, agent_name: l.agent, ref: it.ref, name: it.name, choice, token_hash: h }); return true }
  return { rpc, view, choose }
}
const puts = [], store = { put: async (p, buf) => { puts.push({ p, bytes: buf.length }) }, sign: async (p, s) => `https://store.test/${p}?exp=${s}` }

test('a link: the secret stays on the PC, only its hash goes online; photos go up byte for byte; the agent sees only what the agency chose', async () => {
  await db('profiles').insert({ full_name: 'ALEM BEKELE', date_of_birth: '1998-05-01', religion: 'Muslim', work_experience: 'No experience', passport_number: 'EP1234567', phone_number: '0911000000', photo_path: 'p1.jpg' })
  await db('profile_fields').insert({ profile_id: 1, name: 'CV' }); await db('files').insert({ profile_field_id: 1, path: 'cv1.pdf' })
  const sb = supabase()
  const r = await makeLink(db, sb.rpc, store, { profileIds: [1], agent: 'Al Noor Office', hours: 48, baseUrl: 'https://x.test/functions/v1/agent-page', files })
  const token = r.url.split('#t=')[1]
  assert.ok(token.length >= 30); assert.equal(r.count, 1)
  const seen = sb.view(token)
  assert.equal(seen.items.length, 1); assert.equal(seen.items[0].name, 'ALEM BEKELE')
  assert.deepEqual(Object.keys(seen.items[0].info).sort(), ['age', 'experience', 'religion'])
  assert.ok(!JSON.stringify(seen).includes('EP1234567') && !JSON.stringify(seen).includes('0911000000'), 'no passport number, no phone')
  assert.equal(puts.find(x => /photo/.test(x.p)).bytes, 300_000, 'the photo goes up as it is: same size')
  assert.ok(seen.items[0].photos[0].url.startsWith('https://store.test/') && seen.items[0].cv_url)
  assert.equal(sb.view('not-the-secret'), null)
  assert.equal(JSON.stringify((await listLinks(db))[0]).includes(token), false, 'the list never shows the secret')
  assert.equal(hashOf(token).length, 64)
  globalThis.__sb = sb; globalThis.__token = token
})

test('the agent answers: one task each, the same answer never twice, the agency told', async () => {
  const sb = globalThis.__sb, token = globalThis.__token
  const item = sb.view(token).items[0].id
  assert.equal(sb.choose(token, item, 'choose'), true)
  assert.equal(sb.choose('wrong', item, 'choose'), false)
  const told = []
  const made = await pullChoices(db, sb.rpc, { tell: () => told.push(1) })
  assert.equal(made.length, 1); assert.match(made[0].title, /Al Noor Office chose ALEM BEKELE/); assert.equal(told.length, 1)
  assert.equal((await pullChoices(db, sb.rpc, { tell: () => {} })).length, 0, 'asked again: nothing new')
  sb.choose(token, item, 'not_now')
  const more = await pullChoices(db, sb.rpc, { tell: () => {} })
  assert.match(more[0].title, /said not now to ALEM BEKELE/)
  assert.equal((await db('tasks').count({ n: '*' }).first()).n, 2)
})

test('a revoked link shows nothing and takes no answer; off: the page is off', async () => {
  const sb = globalThis.__sb, token = globalThis.__token
  await revokeLink(db, sb.rpc, hashOf(token))
  assert.equal(sb.view(token), null); assert.equal(sb.choose(token, 'item-0', 'choose'), false)
  assert.equal((await listLinks(db))[0].open, false)
  process.env.ADAL_AGENT_PAGE = '0'
  try { assert.equal(agentPageOn(), false); await assert.rejects(makeLink(db, sb.rpc, store, { profileIds: [1] })); assert.deepEqual(await pullChoices(db, sb.rpc), []) } finally { delete process.env.ADAL_AGENT_PAGE }
})
