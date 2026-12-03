/**
 * agentPage.js — the agent page (2026-12-03, owner: "a foreign agent opens a private, expiring link and sees the CVs the agency shared with them …
 * then chooses online with Choose / Not now; the agency sees the choices at once; works from abroad; no agency PC exposed").
 *
 * How: the PC makes a long random secret and keeps it (settings 'agent_links'); only its SHA-256 goes to Supabase (adal-admin/supabase/keep-agent-page.sql).
 * For each girl it puts online: her name and the few facts the agency shows, her Photo and Full Body Photo exactly as stored (never made smaller)
 * and her CV, in the private storage bucket "agent-share" with signed links that end with the link. The agent's page (the edge function
 * agent-page, public/agent.html) asks Supabase with the secret (anon, two functions only) and answers Choose / Not now there. This PC asks for new
 * answers every 15 s while a link is open: one task "<agent> chose <girl>" / "… said not now to <girl>" per answer (never twice), the pages told at once.
 * No port of any agency PC is open. Off: ADAL_AGENT_PAGE=0.
 */
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

export const agentPageOn = () => process.env.ADAL_AGENT_PAGE !== '0'
export const BUCKET = 'agent-share'
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
export const hashOf = sha
export const newToken = () => crypto.randomBytes(24).toString('base64url')

async function readSetting(db, key) { const r = await db('settings').where({ key }).first().catch(() => null); try { return JSON.parse(r?.value || '{}') || {} } catch { return {} } }
async function writeSetting(db, key, value) {
  const now = new Date().toISOString()
  if (await db('settings').where({ key }).first()) await db('settings').where({ key }).update({ value: JSON.stringify(value), updated_at: now })
  else await db('settings').insert({ key, value: JSON.stringify(value), created_at: now, updated_at: now })
}

/** The Supabase storage of this PC's agency (tests give a mock): put(path, buffer, mime), sign(path, seconds) → full URL. */
export async function agencyStore(db) {
  const { cloudCall, cloudConfig } = await import('./chatCloud.js')
  return {
    put: (p, buf, mime) => cloudCall(db, 'POST', `/storage/v1/object/${BUCKET}/${p}`, buf, { raw: true, headers: { 'Content-Type': mime, 'x-upsert': 'true' } }),
    sign: async (p, secs) => {
      const r = await cloudCall(db, 'POST', `/storage/v1/object/sign/${BUCKET}/${p}`, { expiresIn: secs })
      return `${cloudConfig().url}/storage/v1${r.signedURL || r.signedUrl}`
    },
  }
}

const mimeOf = (f) => ({ '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' })[path.extname(f).toLowerCase()] || 'image/jpeg'

/** What the agent sees of one girl (only these facts; never the phone, passport number, address …). */
export async function itemOf(db, p, store, { secs, linkId, files = null }) {
  const { exportPhotoPath, exportFilePath } = files || await import('./branchMerge.js')
  const put = async (kind, file) => {
    if (!file || !fs.existsSync(file)) return null
    const name = `${linkId}/${p.id}-${kind}${path.extname(file) || ''}`
    await store.put(name, fs.readFileSync(file), mimeOf(file))   // the file as it is: no resize, no recompress
    return { kind, url: await store.sign(name, secs) }
  }
  const photos = (await Promise.all([put('photo', await exportPhotoPath(db, p.id, 'photo_path')), put('full_body', await exportPhotoPath(db, p.id, 'full_body_photo_path'))])).filter(Boolean)
  const cv = await db('profile_fields').join('files', 'files.profile_field_id', 'profile_fields.id').where('profile_fields.profile_id', p.id).where('profile_fields.name', 'CV').orderBy('files.id', 'desc').first('files.id').catch(() => null)
  const cvFile = cv ? await put('cv', await exportFilePath(db, cv.id)) : null
  const age = p.date_of_birth ? Math.floor((Date.now() - new Date(p.date_of_birth)) / 31557600000) : null
  const info = Object.fromEntries(Object.entries({ age, religion: p.religion, experience: p.work_experience, experience_country: p.experience_country, experience_years: p.experience_years, marital_status: p.marital_status, children: p.children_count, nationality: p.nationality, skills: p.skills }).filter(([, v]) => v !== null && v !== undefined && v !== ''))
  return { ref: String(p.id), name: p.full_name || '', info, photos, cv_url: cvFile?.url || null }
}

/** A private link for one agent with these girls. → { url, until, count }. `baseUrl`: where the agent page is served. */
export async function makeLink(db, rpc, store, { profileIds = [], agent = '', title = '', hours = 72, baseUrl = '', files = null } = {}) {
  if (!agentPageOn()) throw Object.assign(new Error('The agent page is switched off.'), { status: 404 })
  const ids = [...new Set((profileIds || []).map(Number).filter(Boolean))].slice(0, 100)
  if (!ids.length) throw Object.assign(new Error('Choose the girls to show.'), { status: 400 })
  const token = newToken(), hash = sha(token), secs = Math.min(Math.max(Number(hours) || 72, 1), 24 * 14) * 3600
  const until = await rpc('keep_agent_link_make', { p_hash: hash, p_title: title || `CVs for ${agent || 'an agent'}`, p_agent: agent, p_hours: Math.round(secs / 3600) })
  const profiles = await db('profiles').whereIn('id', ids).select('*')
  const items = []
  for (const p of profiles) items.push(await itemOf(db, p, store, { secs, linkId: hash.slice(0, 16), files }))
  await rpc('keep_agent_items_put', { p_hash: hash, p_items: items })
  const links = await readSetting(db, 'agent_links')
  links[hash] = { token, agent, title, ids: profiles.map(p => p.id), until, made_at: new Date().toISOString() }
  await writeSetting(db, 'agent_links', links)
  return { url: `${String(baseUrl).replace(/\/$/, '')}#t=${token}`, until, count: items.length, hash }
}

export async function listLinks(db) {
  const links = await readSetting(db, 'agent_links')
  return Object.entries(links).map(([hash, l]) => ({ hash, agent: l.agent, title: l.title, count: (l.ids || []).length, until: l.until, open: Date.parse(l.until) > Date.now() && !l.revoked })).sort((a, b) => String(b.until).localeCompare(String(a.until)))
}
export async function revokeLink(db, rpc, hash) {
  await rpc('keep_agent_revoke', { p_hash: hash })
  const links = await readSetting(db, 'agent_links'); if (links[hash]) { links[hash].revoked = true; await writeSetting(db, 'agent_links', links) }
}

const WORDS = { choose: (a, n) => `✅ ${a} chose ${n}`, not_now: (a, n) => `⏸ ${a} said not now to ${n}` }
/** New answers → one task each (never twice), the pages told. Returns the notices made. */
export async function pullChoices(db, rpc, { tell = null } = {}) {
  if (!agentPageOn()) return []
  const state = await readSetting(db, 'agent_choices_state')
  const rows = (await rpc('keep_agent_choices_since', { p_after: state.after || 0 })) || []
  const made = []
  for (const r of rows) {
    const title = (WORDS[r.choice] || WORDS.choose)(r.agent_name || 'An agent', r.name || 'a girl')
    const key = `chosen|${r.ref}|AGENT ${r.id}`
    if (!(await db('tasks').where({ description: key }).first())) {
      await db('tasks').insert({ type: 'automation', title, description: key, status: 'pending', profile_id: Number(r.ref) || null, assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString() })
      made.push({ id: r.id, title, ref: r.ref, choice: r.choice })
    }
    state.after = Math.max(state.after || 0, Number(r.id))
  }
  if (rows.length) await writeSetting(db, 'agent_choices_state', state)
  if (made.length) { try { (tell || (async () => { const c = await import('./changes.js'); c.changed('tasks'); c.changed('agent_choices') }))() } catch {} }
  return made
}

let timer = null
export function startAgentPage(db, { isFollower = () => false, every = 15000 } = {}) {
  if (!agentPageOn() || timer) return
  timer = setInterval(async () => {
    try {
      if (isFollower()) return
      const open = (await listLinks(db)).some(l => l.open)
      if (!open) return
      const { agencyRpc } = await import('./branchShare.js')
      await pullChoices(db, await agencyRpc(db))
    } catch {}
  }, every); timer.unref?.()
}
