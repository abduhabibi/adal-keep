// Each Saudi agent's own EPRO (the owner, 2026-12-02), in its own module.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import { saveDesign, designOf, makeEpro, fill, agentsWithDesigns, eproOn, pageOf, DEFAULT_HTML } from '../src/services/eproDesigns.js'

// wakala.js loads whatsapp.js (its timers): the file ends when its tests have.
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300) })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
async function office() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('whatsapp_agents', t => { t.increments('id'); t.string('name'); t.string('chat_id'); t.string('musaned_office'); t.boolean('active') })
  await db.schema.createTable('whatsapp_sends', t => { t.increments('id'); t.integer('profile_id'); t.integer('agent_id'); t.string('status') })
  await db.schema.createTable('profiles', t => { t.increments('id'); for (const c of ['full_name', 'passport_number', 'nationality', 'date_of_birth', 'religion', 'employer_name', 'contract_number', 'visa_number', 'musaned_pro', 'passport_expiry_date', 'labor_id']) t.string(c) })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name'); t.string('data_type'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('original_name'); t.string('path'); t.string('mimetype'); t.integer('size'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('settings', t => { t.string('key'); t.string('value') })
  await db('whatsapp_agents').insert([{ name: 'Riyadh Office', chat_id: '966500000001@c.us', musaned_office: 'AL RIYADH RECRUITMENT', active: 1 }, { name: 'Jeddah Office', chat_id: '966500000002@c.us', musaned_office: 'JEDDAH STAR', active: 1 }])
  await db('profiles').insert({ full_name: 'Amina <Test>', passport_number: 'EP1234567', nationality: 'Ethiopian', religion: 'Muslim', musaned_pro: 'JEDDAH STAR', employer_name: 'Mr. Employer' })
  return db
}

test('the page fills her data (escaped) and shows a picture only when there is one', () => {
  assert.equal(fill('<b>{{full_name}}</b>{{#stamp}}<img src="{{stamp}}">{{/stamp}}', { full_name: 'A <b>', stamp: '' }), '<b>A &lt;b&gt;</b>')
  assert.equal(fill('{{#stamp}}<img src="{{stamp}}">{{/stamp}}', { stamp: PNG }), `<img src="${PNG}">`)
})

test('each agent has its own design and signature; the agent who chose her is used by itself', async () => {
  const db = await office()
  await saveDesign(db, 1, { signature: PNG })
  await saveDesign(db, 2, { signature: PNG, stamp: PNG, html_content: '<p>JEDDAH {{full_name}} {{#signature}}<img src="{{signature}}">{{/signature}}</p>' })
  assert.equal((await designOf(db, 1)).html_content, DEFAULT_HTML)   // a new design starts from the default page
  assert.deepEqual((await agentsWithDesigns(db)).map(a => [a.name, a.has_design]), [['Jeddah Office', true], ['Riyadh Office', true]])
  let drawn = ''
  const draw = async (html, out) => { drawn = html; (await import('fs')).writeFileSync(out, '%PDF-1.4 test') }
  const made = await makeEpro(db, 1, null, { draw })   // her Musaned office is Jeddah Star → the Jeddah agent
  assert.equal(made.agent.name, 'Jeddah Office')
  assert.match(drawn, /JEDDAH Amina &lt;Test&gt;/); assert.ok(drawn.includes(PNG))
  const f = await db('files').where('id', made.file_id).first()
  assert.equal(f.mimetype, 'application/pdf'); assert.match(f.original_name, /^EPRO_Amina_Test_Jeddah_Office\.pdf$/)
  assert.equal((await db('profile_fields').where('id', f.profile_field_id).first()).name, 'EPRO')
  const other = await makeEpro(db, 1, 1, { draw })   // a person picks another agent
  assert.equal(other.agent.name, 'Riyadh Office'); assert.match(drawn, /EPRO — Employment Approval/)
  ;(await import('fs')).rmSync((await import('path')).join(process.cwd(), 'data', 'SafeStorage', f.path), { force: true })
  await db.destroy()
})

test('an agent with no design, or no agent known: said plainly; bad pictures refused; off switch', async () => {
  const db = await office()
  await assert.rejects(makeEpro(db, 1, null, { draw: async () => {} }), /Jeddah Office has no EPRO design yet/)
  await db('profiles').update({ musaned_pro: null })
  await assert.rejects(makeEpro(db, 1, null, { draw: async () => {} }), /Pick her Saudi agent/)
  await assert.rejects(saveDesign(db, 1, { signature: 'data:text/html;base64,PGI+' }), /must be a picture/)
  assert.equal(eproOn({ ADAL_EPRO_DESIGNS: '0' }), false)
  assert.match(pageOf(null, {}), /EPRO — Employment Approval/)
  await db.destroy()
})

test('the routes: agents, save, preview with the agent\'s signature; off → 404', async () => {
  const express = (await import('express')).default, http = await import('http')
  const { default: router } = await import('../src/routes/epro.js')
  const db = await office()
  const app = express(); app.use(express.json({ limit: '15mb' })); app.locals.db = db; app.use('/api', router)
  const server = http.createServer(app).listen(0); const u = `http://127.0.0.1:${server.address().port}/api`
  try {
    assert.equal((await (await fetch(`${u}/epro/agents`)).json()).agents.length, 2)
    assert.equal((await (await fetch(`${u}/epro/designs/2`)).json()).is_default, true)
    const put = await fetch(`${u}/epro/designs/2`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signature: PNG }) })
    assert.equal(put.status, 200)
    const html = await (await fetch(`${u}/epro/designs/2/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile_id: 1 }) })).text()
    assert.ok(html.includes(PNG)); assert.match(html, /Amina &lt;Test&gt;/)
    assert.equal((await (await fetch(`${u}/epro/for/1`)).json()).agent.name, 'Jeddah Office')
    process.env.ADAL_EPRO_DESIGNS = '0'
    assert.equal((await fetch(`${u}/epro/agents`)).status, 404)
  } finally { delete process.env.ADAL_EPRO_DESIGNS; server.close(); await db.destroy() }
})
