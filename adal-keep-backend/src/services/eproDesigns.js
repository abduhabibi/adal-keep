/**
 * eproDesigns.js — each Saudi agent's own EPRO paper (the owner, 2026-12-02: "assign the epro for each agents, because
 * this thing is just like CV, different EPRO SIGNATURE for every agent in SAUDI"; "do all this without touching anything
 * from what we have built, through sandboxing").
 *
 * The Saudi agents are the WhatsApp agents (whatsapp_agents: the offices her CV goes to, each with its Musaned office).
 * Each agent gets ONE design here, like a CV template: its own page (HTML + CSS, edited on the EPRO designs page), its
 * header, its signature and its stamp. "Make EPRO" on a girl fills the agent's page with her profile data and draws the
 * PDF (the CV's own PDF drawing, cvRender.htmlToPdf — read, not changed); it goes into her documents as "EPRO".
 * The agent is the one who chose her (wakala.agentFor: her Musaned office, else the agent her CV went to as chosen), so
 * the same agent's EPRO is used for her by itself; a person can pick another.
 *
 * Its own table (epro_designs, made here when first used; copied between the PCs like any table with an id) and its own
 * routes. The pictures are kept inside the row, byte for byte as uploaded (nothing shrunk), so every PC has them.
 * Nothing that exists is changed: CV templates, the EPRO robot (it still uploads Settings → EPRO signature), the tests.
 * Off: ADAL_EPRO_DESIGNS=0 (the routes answer 404, the buttons hide).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

export const eproOn = (env = process.env) => env.ADAL_EPRO_DESIGNS !== '0'
const SAFE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'SafeStorage')
const PICS = ['header', 'signature', 'stamp']
const IMG = /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const MAX_PIC = 8 * 1024 * 1024

export const DEFAULT_HTML = `<div class="epro">
  {{#header}}<img class="head" src="{{header}}">{{/header}}
  <h1>EPRO — Employment Approval</h1>
  <p class="sub">{{agent_name}}{{#musaned_office}} · {{musaned_office}}{{/musaned_office}}</p>
  <div class="row">
    <table>
      <tr><th>Name</th><td>{{full_name}}</td></tr>
      <tr><th>Passport number</th><td>{{passport_number}}</td></tr>
      <tr><th>Nationality</th><td>{{nationality}}</td></tr>
      <tr><th>Date of birth</th><td>{{date_of_birth}}</td></tr>
      <tr><th>Religion</th><td>{{religion}}</td></tr>
      <tr><th>Employer</th><td>{{employer_name}}</td></tr>
      <tr><th>Contract number</th><td>{{contract_number}}</td></tr>
      <tr><th>Visa number</th><td>{{visa_number}}</td></tr>
    </table>
    {{#photo}}<img class="photo" src="{{photo}}">{{/photo}}
  </div>
  <p>We approve the employment request of the worker named above.</p>
  <div class="sign">
    <div>Date: {{today}}</div>
    <div class="marks">{{#signature}}<img src="{{signature}}">{{/signature}}{{#stamp}}<img src="{{stamp}}">{{/stamp}}</div>
    <div>{{agent_name}}</div>
  </div>
</div>`
export const DEFAULT_CSS = `.epro{font-family:Arial,sans-serif;padding:18mm 16mm;color:#111}
.head{width:100%;max-height:45mm;object-fit:contain;margin-bottom:6mm}
h1{font-size:20pt;margin:0 0 2mm}.sub{color:#555;margin:0 0 8mm}
.row{display:flex;gap:8mm;align-items:flex-start}table{border-collapse:collapse;flex:1}
th,td{border:1px solid #bbb;padding:2.5mm 3mm;text-align:left;font-size:11pt}th{background:#f3f4f6;width:42%}
.photo{width:38mm;height:48mm;object-fit:cover;border:1px solid #bbb}
.sign{margin-top:16mm;display:flex;justify-content:space-between;align-items:flex-end}
.marks{display:flex;gap:6mm;align-items:flex-end}.marks img{max-height:32mm;max-width:60mm;object-fit:contain}`

export async function ensureTable(db) {
  if (await db.schema.hasTable('epro_designs')) return
  await db.schema.createTable('epro_designs', t => {
    t.increments('id')
    t.integer('agent_id').notNullable()
    t.text('html_content'); t.text('css_content')
    t.text('header'); t.text('signature'); t.text('stamp')   // data URIs, as uploaded
    t.timestamps(true, true)
  }).catch(e => { if (!/already exists/i.test(e.message)) throw e })
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
/** {{name}} (escaped; pictures as they are) and {{#name}} … {{/name}} (only when it has a value). */
export function fill(html, data) {
  let out = String(html || '').replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, k, inner) => (data[k] ? inner : ''))
  return out.replace(/\{\{(\w+)\}\}/g, (_, k) => (/^data:image\//.test(String(data[k] || '')) ? data[k] : esc(data[k])))
}

export async function agentsWithDesigns(db) {
  await ensureTable(db)
  const agents = await db('whatsapp_agents').select('id', 'name', 'musaned_office', 'active').orderBy('name').catch(() => [])
  const has = new Set((await db('epro_designs').select('agent_id')).map(r => r.agent_id))
  return agents.map(a => ({ ...a, has_design: has.has(a.id) }))
}

export async function designOf(db, agentId) {
  await ensureTable(db)
  return db('epro_designs').where('agent_id', Number(agentId)).orderBy('id', 'desc').first()
}

/** Saves the agent's design. body: { html_content, css_content, header, signature, stamp } (a picture: data URI, '' = remove, undefined = keep). */
export async function saveDesign(db, agentId, body = {}) {
  await ensureTable(db)
  const agent = await db('whatsapp_agents').where('id', Number(agentId)).first()
  if (!agent) throw Object.assign(new Error('That agent is not here.'), { status: 404 })
  const row = { updated_at: new Date().toISOString() }
  if (body.html_content !== undefined) row.html_content = String(body.html_content)
  if (body.css_content !== undefined) row.css_content = String(body.css_content)
  for (const k of PICS) {
    if (body[k] === undefined) continue
    const v = String(body[k] || '')
    if (v && (!IMG.test(v) || v.length > MAX_PIC * 1.4)) throw Object.assign(new Error(`The ${k} must be a picture (PNG, JPG, WEBP) up to 8 MB.`), { status: 400 })
    row[k] = v || null
  }
  const had = await designOf(db, agentId)
  if (had) await db('epro_designs').where('id', had.id).update(row)
  else await db('epro_designs').insert({ agent_id: Number(agentId), html_content: DEFAULT_HTML, css_content: DEFAULT_CSS, created_at: row.updated_at, ...row })
  return designOf(db, agentId)
}

/** Her newest Photo, byte for byte (the photo-quality rule). */
async function photoOf(db, profileId) {
  const rows = await db('files').join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
    .where('profile_fields.profile_id', profileId).andWhere('profile_fields.name', 'Photo').orderBy('files.id', 'desc').select('files.path', 'files.mimetype')
  const { resolveStoredPath } = await import('./cvRender.js')
  for (const r of rows) {
    const p = resolveStoredPath(r.path)
    if (p && fs.existsSync(p)) return `data:${/^image\//.test(r.mimetype || '') ? r.mimetype : 'image/jpeg'};base64,${fs.readFileSync(p).toString('base64')}`
  }
  return ''
}

export async function dataFor(db, p, agent, design) {
  const s = await db('settings').where('key', 'agency_name').first().catch(() => null)
  return {
    full_name: p.full_name, passport_number: p.passport_number, nationality: p.nationality, date_of_birth: p.date_of_birth,
    religion: p.religion, employer_name: p.employer_name, contract_number: p.contract_number, visa_number: p.visa_number,
    passport_expiry_date: p.passport_expiry_date, labor_id: p.labor_id, musaned_office: agent?.musaned_office || p.musaned_pro || '',
    agent_name: agent?.name || '', agency_name: s?.value || '', today: new Date().toISOString().slice(0, 10),
    photo: await photoOf(db, p.id), header: design?.header || '', signature: design?.signature || '', stamp: design?.stamp || '',
  }
}

export const pageOf = (design, data) => `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:0}html,body{margin:0}${design?.css_content ?? DEFAULT_CSS}</style></head><body>${fill(design?.html_content ?? DEFAULT_HTML, data)}</body></html>`

/** The agent for her: the one who chose her (wakala.agentFor). → agent row or null. */
export async function agentForHer(db, p) {
  try { return await (await import('./wakala.js')).agentFor(db, p) } catch { return null }
}

/** Her EPRO with the agent's design → { file_id, original_name, agent }. agentId: null = the agent who chose her. */
export async function makeEpro(db, profileId, agentId = null, { draw = null } = {}) {
  const p = await db('profiles').where('id', Number(profileId)).first()
  if (!p) throw Object.assign(new Error('Profile not found'), { status: 404 })
  const agent = agentId ? await db('whatsapp_agents').where('id', Number(agentId)).first() : await agentForHer(db, p)
  if (!agent) throw Object.assign(new Error('Pick her Saudi agent: none is known to have chosen her.'), { status: 400 })
  const design = await designOf(db, agent.id)
  if (!design) throw Object.assign(new Error(`${agent.name} has no EPRO design yet: make it on the EPRO designs page.`), { status: 400 })
  const html = pageOf(design, await dataFor(db, p, agent, design))
  fs.mkdirSync(SAFE, { recursive: true })
  const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
  const filename = `AdalEPRO_${p.id}_${slug(p.full_name)}_${slug(agent.name)}_${Date.now()}.pdf`
  const out = path.join(SAFE, filename)
  await (draw || (async (h, o) => (await import('./cvRender.js')).htmlToPdf(h, o)))(html, out)
  let field = await db('profile_fields').where({ profile_id: p.id, name: 'EPRO' }).first()
  const now = new Date().toISOString()
  if (!field) {
    const [fid] = await db('profile_fields').insert({ profile_id: p.id, name: 'EPRO', data_type: 'file', created_at: now, updated_at: now })
    field = { id: Number(fid?.id ?? fid) }
  }
  const original_name = `EPRO_${slug(p.full_name)}_${slug(agent.name)}.pdf`
  const [fileId] = await db('files').insert({ profile_field_id: field.id, original_name, path: filename, mimetype: 'application/pdf', size: fs.statSync(out).size, created_at: now, updated_at: now })
  return { file_id: Number(fileId?.id ?? fileId), original_name, agent: { id: agent.id, name: agent.name } }
}
