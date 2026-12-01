/**
 * Send profiles on WhatsApp (the owner, 2026-12-01: "the whatsapp connection to send profiles"):
 * from her profile or the selected girls of the list, to any chat of the linked WhatsApp (brokers
 * first, then recent chats, or a typed number); the person ticks what goes — her CV (PDF, the
 * current design, full quality), her photo and full-body photo and passport (the original files,
 * sent as files so WhatsApp does not recompress them), a short text — sees it, and presses Send.
 * Nothing is ever sent by itself. Several girls: one after the other, a short gap between them.
 * Each send is kept (wa_profile_sends) and shown in her day-by-day record.
 * WhatsApp not connected, or the PC holding it off: said plainly, never a silent failure.
 * Off: ADAL_WA_SEND_PROFILE=0 (the routes answer 404, the button is not shown).
 */
import fs from 'fs'
import path from 'path'

export const waProfileOn = (env = process.env) => env.ADAL_WA_SEND_PROFILE !== '0'
const need = () => { if (!waProfileOn()) throw Object.assign(new Error('Sending profiles on WhatsApp is switched off on this PC'), { status: 404 }) }

export const ITEMS = [
  { key: 'cv', label: 'CV (PDF)' },
  { key: 'photo', label: 'Photo', field: 'Photo' },
  { key: 'full_body', label: 'Full body photo', field: 'Full Body Photo' },
  { key: 'passport', label: 'Passport', field: 'Passport' },
  { key: 'text', label: 'Short text' },
]
export const DEFAULT_ITEMS = ['cv', 'text']
const GAP_MS = () => Number(process.env.ADAL_WA_PROFILE_GAP_MS ?? 4000)

const ageOf = (dob, now = new Date()) => {
  const d = new Date(dob)
  if (!dob || isNaN(d)) return null
  let a = now.getFullYear() - d.getFullYear()
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) a--
  return a > 0 && a < 100 ? a : null
}

/** The short text: name, age, religion, experience, salary — only what she has. */
export function profileText(p) {
  const age = ageOf(p?.date_of_birth)
  const exp = /^\s*have/i.test(p?.work_experience || '') ? `Experienced${p?.experience_country ? ` (${p.experience_country})` : ''}` : (p?.work_experience ? 'No experience' : '')
  return [
    p?.full_name,
    age ? `Age: ${age}` : '',
    p?.religion ? `Religion: ${p.religion}` : '',
    exp ? `Experience: ${exp}` : '',
    p?.salary ? `Salary: ${p.salary}` : '',
  ].filter(Boolean).join('\n')
}

/** The newest file in one of her boxes (Photo, Full Body Photo, Passport), the original as stored. */
async function fileOfBox(db, profileId, box) {
  const f = await db('profile_fields').join('files', 'files.profile_field_id', 'profile_fields.id')
    .where('profile_fields.profile_id', profileId).where('profile_fields.name', box)
    .orderBy('files.id', 'desc').first('files.path', 'files.original_name', 'files.size', 'files.mimetype').catch(() => null)
  if (!f) return null
  const { resolveStoredPath } = await import('./cvRender.js')
  const abs = resolveStoredPath(f.path)
  if (!abs || !fs.existsSync(abs)) return null
  return { path: abs, name: f.original_name || path.basename(abs), size: fs.statSync(abs).size }
}

/** The CV design: the one last made for her, else the first active template. */
async function cvTemplate(db, profileId) {
  const last = await db('generated_cvs').where({ profile_id: profileId }).orderBy('id', 'desc').first('template_id').catch(() => null)
  if (last?.template_id && await db('cv_templates').where('id', last.template_id).first('id').catch(() => null)) return last.template_id
  return (await db('cv_templates').where('is_active', 1).orderBy('id').first('id').catch(() => null))?.id || null
}

/** What can go for her (shown as ticks, CV and text ticked), and the text as it will read. */
export async function itemsOf(db, profileId) {
  need()
  const p = await db('profiles').where('id', profileId).first()
  if (!p) throw Object.assign(new Error('Profile not found'), { status: 404 })
  const out = []
  for (const it of ITEMS) {
    if (it.key === 'cv') { out.push({ ...it, has: !!(await cvTemplate(db, p.id)) }); continue }
    if (it.key === 'text') { out.push({ ...it, has: true, text: profileText(p) }); continue }
    const f = await fileOfBox(db, p.id, it.field)
    out.push({ ...it, has: !!f, name: f?.name || '', size: f?.size || 0 })
  }
  return { profile_id: p.id, name: p.full_name || '', items: out, default: DEFAULT_ITEMS }
}

/** Who to send to: brokers with a number first, then the WhatsApp's recent chats; `connected` says plainly. */
export async function chatsToPick(db, key) {
  need()
  const brokers = (await db('brokers').select('id', 'name', 'contact1', 'contact2').catch(() => []))
    .map(b => ({ kind: 'broker', id: `broker:${b.id}`, name: b.name || '', number: String(b.contact1 || b.contact2 || '').replace(/[^\d+]/g, '') }))
    .filter(b => b.number.replace(/\D/g, '').length >= 8)
  const W = await import('./whatsapp.js')
  let chats = [], connected = true, why = ''
  try { chats = (await W.listChats(key)).map(c => ({ kind: c.group ? 'group' : 'chat', id: c.id, name: c.name, at: c.at })) }
  catch (e) { connected = false; why = e.message }
  return { connected, why, brokers, chats }
}

/** A picked chat → its WhatsApp chat id (a broker or a typed number: looked up on WhatsApp). */
async function chatIdOf(db, key, to) {
  const W = await import('./whatsapp.js')
  if (/^[\w.+-]+@(c|g)\.us$/.test(String(to?.chat_id || ''))) return { id: to.chat_id, name: to.name || to.chat_id }
  if (/^broker:\d+$/.test(String(to?.chat_id || ''))) {
    const b = await db('brokers').where('id', Number(to.chat_id.split(':')[1])).first()
    if (!b) throw Object.assign(new Error('That broker is not there any more'), { status: 404 })
    return { id: await W.chatForNumber(key, b.contact1 || b.contact2), name: b.name || '' }
  }
  if (to?.number) return { id: await W.chatForNumber(key, to.number), name: to.name || String(to.number) }
  throw Object.assign(new Error('Pick who to send to'), { status: 400 })
}

/** One girl: the ticked items, one after the other; the text rides on the first file (or goes alone). */
async function sendOne(db, key, client, wweb, chat, p, items, text, by, from) {
  const files = []
  if (items.includes('cv')) {
    const tid = await cvTemplate(db, p.id)
    if (!tid) throw new Error('No CV design (Settings → CV templates)')
    const W = await import('./whatsapp.js')
    const f = await W.cvFor(db, p, tid)
    files.push({ path: f.path, name: f.original_name || `${p.full_name || 'CV'}.pdf`, what: 'CV' })
  }
  for (const it of ITEMS.filter(i => i.field && items.includes(i.key))) {
    const f = await fileOfBox(db, p.id, it.field)
    if (f) files.push({ ...f, what: it.label })
  }
  const caption = items.includes('text') ? (String(text ?? '').trim() || profileText(p)) : ''
  if (!files.length && !caption) throw new Error('Nothing to send for her (no CV, photos or passport)')
  const ids = []
  if (!files.length) ids.push((await client.sendMessage(chat.id, caption))?.id?._serialized || '')
  for (const [i, f] of files.entries()) {
    const media = wweb.MessageMedia.fromFilePath(f.path)
    media.filename = f.name
    // As a document: the original file, as it is — WhatsApp recompresses pictures sent as photos.
    const m = await client.sendMessage(chat.id, media, { sendMediaAsDocument: true, caption: i === 0 ? caption : '' })
    ids.push(m?.id?._serialized || '')
  }
  const what = [...files.map(f => f.what), ...(caption ? ['text'] : [])]
  await db('wa_profile_sends').insert({ profile_id: p.id, chat_id: chat.id, chat_name: chat.name, items: JSON.stringify(what), message_ids: JSON.stringify(ids), status: 'sent', sent_by: by || null, sent_from: from || null, sent_at: new Date().toISOString() })
  return what
}

/** The send now going (per WhatsApp): how far it is. */
export const jobs = {}

/**
 * Pressed Send: these girls to this chat, in the background (one after the other, a short
 * gap between them); `jobs[key]` tells how far. Throws at once when WhatsApp is not connected.
 */
export async function sendProfiles(db, key, { profileIds = [], to = null, items = DEFAULT_ITEMS, text = '' } = {}, by = '', from = '', { wait = false } = {}) {
  need()
  const ids = [...new Set((profileIds || []).map(Number).filter(Boolean))]
  if (!ids.length) throw Object.assign(new Error('Choose the profiles to send'), { status: 400 })
  const pick = (items || []).filter(k => ITEMS.some(i => i.key === k))
  if (!pick.length) throw Object.assign(new Error('Tick what to send'), { status: 400 })
  if (jobs[key]?.running) throw Object.assign(new Error('A send is going already: wait for it to finish'), { status: 409 })
  const W = await import('./whatsapp.js')
  const client = await W.clientFor(key)   // throws "Your WhatsApp is not connected …"
  const chat = await chatIdOf(db, key, to)
  const { default: wweb } = await import('whatsapp-web.js')
  const job = jobs[key] = { running: true, total: ids.length, done: 0, to: chat.name, results: [] }
  const run = (async () => {
    for (const [n, id] of ids.entries()) {
      const p = await db('profiles').where('id', id).first()
      try {
        if (!p) throw new Error('Profile not found')
        const what = await sendOne(db, key, client, wweb, chat, p, pick, ids.length === 1 ? text : '', by, from)
        job.results.push({ profile_id: id, name: p.full_name, ok: true, sent: what })
      } catch (e) {
        await db('wa_profile_sends').insert({ profile_id: id, chat_id: chat.id, chat_name: chat.name, items: JSON.stringify(pick), status: 'failed', error: String(e?.message || e).slice(0, 300), sent_by: by || null, sent_from: from || null, sent_at: new Date().toISOString() }).catch(() => {})
        job.results.push({ profile_id: id, name: p?.full_name || `#${id}`, ok: false, error: String(e?.message || e) })
      }
      job.done = n + 1
      if (n < ids.length - 1) await new Promise(r => setTimeout(r, GAP_MS()))   // a person's pace between girls
    }
    job.running = false
    if (by) console.log(`[whatsapp ${key}] ${job.results.filter(r => r.ok).length}/${ids.length} profile(s) sent by ${by} to ${chat.name}`)
  })()
  if (wait) await run
  else run.catch(e => { job.running = false; job.error = e.message })
  return { started: true, total: ids.length, to: chat.name }
}

/** Her sends (newest first), for her day-by-day record: "CV sent to <chat> on WhatsApp, 14:20". */
export async function sendsFor(db, profileId) {
  const rows = await db('wa_profile_sends').where({ profile_id: profileId, status: 'sent' }).orderBy('id', 'desc').limit(200).catch(() => [])
  return rows.map(r => {
    let what = []
    try { what = JSON.parse(r.items || '[]') } catch {}
    const t = new Date(r.sent_at)
    const main = what.filter(w => w !== 'text')
    const list = main.length ? main.join(', ') : 'Text'
    return { day: isNaN(t) ? '' : t.toLocaleDateString('en-CA'), at: r.sent_at, line: `${list} sent to ${r.chat_name || 'a chat'} on WhatsApp, ${isNaN(t) ? '' : t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }
  })
}
