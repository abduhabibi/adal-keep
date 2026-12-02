/**
 * askCvFirst.js — her CV is asked for first, Musaned is a separate choice (the owner, 2026-12-01: "whenever I make a CV,
 * I need it to ask me to create the CV first, instead of jumping to Musaned").
 *
 * The first stage (firstStage.js) made her CV by itself and then queued "Musaned: Add candidate" by itself. Now:
 *   1. a girl ready for her CV → ONE question, in every window and on the phones: "Create her CV now?" (Yes / Not now);
 *   2. Yes → her CV is made; once she has a CV (made here or on the CV page) and Musaned has what it needs →
 *      a second question: "Send her to Musaned now?" (Yes / Not now). Yes queues "Musaned: Add candidate".
 * Nothing goes to Musaned by itself. Each question is asked once per girl ("Not now" is not asked again by itself; the CV
 * page and her Musaned button stay). They are rows of the tasks list (description 'askcv|<id>' / 'askmusaned|<id>'), so
 * they are also in the 🔔 list. The chosen-girl, LMIS and other checks are not touched.
 * Off: ADAL_ASK_CV_FIRST=0 — the first stage makes the CV and queues Musaned by itself, as before.
 */
import { withAgencyPassword } from './agencyPassword.js'
export const askCvOn = (env = process.env) => env.ADAL_ASK_CV_FIRST !== '0'

const KINDS = {
  cv: { key: 'askcv', title: (n) => `Create her CV now? — ${n}`, push: (n) => `Create ${n}'s CV now?` },
  musaned: { key: 'askmusaned', title: (n) => `Send her to Musaned now? — ${n}`, push: (n) => `${n}'s CV is ready. Send her to Musaned now?` },
}
export const askKey = (kind, profileId) => `${KINDS[kind].key}|${profileId}`

/** Asks once (never again for the same girl and step, however it was answered). → the question, or null. */
export async function ask(db, kind, p, { live = null, phone = null } = {}) {
  const key = askKey(kind, p.id)
  if (await db('tasks').where({ profile_id: p.id, description: key }).first()) return null
  const name = p.full_name || `profile ${p.id}`
  const title = KINDS[kind].title(name)
  const [id] = await db('tasks').insert({ type: 'automation', title, description: key, status: 'pending', profile_id: p.id, assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString(), payload: JSON.stringify({ ask: kind }) })
  const q = { id: Number(id?.id ?? id), kind, profile_id: p.id, name, title }
  ;(async () => {
    try { await (live || (async (m) => (await import('./liveChannel.js')).broadcast(m)))({ t: 'ask', ...q }) } catch {}
    try { await (phone || (async (d) => (await import('./fcmPush.js')).pushToPhones(db, d)))({ type: 'ask', kind, profile_id: p.id, name, title: KINDS[kind].push(name) }) } catch {}
  })()
  console.log(`[ask] ${title} (#${q.id})`)
  return q
}

/** The questions waiting for an answer (every window and phone shows them). */
export async function openQuestions(db) {
  const rows = await db('tasks').where('status', 'pending').andWhere(q => q.where('description', 'like', 'askcv|%').orWhere('description', 'like', 'askmusaned|%'))
    .orderBy('id').limit(20).select('id', 'title', 'description', 'profile_id')
  return rows.map(r => ({ id: r.id, title: r.title, profile_id: r.profile_id, kind: r.description.startsWith('askcv|') ? 'cv' : 'musaned' }))
}

/**
 * A person's answer. yes: 'cv' → her CV is made now (the agency's first template); 'musaned' → Musaned: Add candidate queued.
 * → { ok, done, text }. `make` / `queue` are stand-ins (tests).
 */
export async function answer(db, id, yes, { make = null, queue = null } = {}) {
  const t = await db('tasks').where('id', id).first()
  if (!t || !/^ask(cv|musaned)\|/.test(t.description || '')) throw Object.assign(new Error('This question is not here any more.'), { status: 404 })
  if (t.status !== 'pending') return { ok: true, done: false, text: 'Answered already.' }
  const kind = t.description.startsWith('askcv|') ? 'cv' : 'musaned'
  const mark = (said) => db('tasks').where('id', id).update({ status: 'done', payload: JSON.stringify({ ask: kind, answer: said, at: new Date().toISOString() }) })
  if (!yes) { await mark('not now'); return { ok: true, done: false, text: 'Not now.' } }
  const p = await db('profiles').where('id', t.profile_id).first()
  if (!p) { await mark('gone'); throw Object.assign(new Error('Her profile is not there any more.'), { status: 404 }) }
  if (kind === 'cv') {
    const made = await (make || makeCv)(db, p)
    await mark('yes')
    console.log(`[ask] ✓ CV made for ${p.full_name} (#${p.id}) — a person said Yes: ${made?.original_name || ''}`)
    return { ok: true, done: true, text: `Her CV is made${made?.original_name ? `: ${made.original_name}` : ''}.`, file_id: made?.file_id || null }
  }
  const q = await (queue || queueMusaned)(db, p)
  await mark('yes')
  return { ok: true, done: !!q, text: q ? 'Musaned: Add candidate is in line for her.' : 'She is in line for Musaned already.' }
}

async function makeCv(db, p) {
  const template = await db('cv_templates').where('is_active', 1).orderBy('id').first()
  if (!template) throw Object.assign(new Error('There is no CV template — add one on the CV page.'), { status: 400 })
  const { generateCvFile } = await import('../routes/cv.js')
  return generateCvFile(db, p, template, {}, 'auto')
}

/** "Musaned: Add candidate" for her, with the default Musaned account (not twice: taskGate.js). → true when queued. */
export async function queueMusaned(db, p, { why = 'a person said Yes: send her to Musaned', by = 'a person', log = console.log } = {}) {
  const acct = await withAgencyPassword(db, await db('musaned_accounts').orderBy('is_default', 'desc').first().catch(() => null))
  if (!acct) throw Object.assign(new Error('There is no Musaned account on this PC.'), { status: 400 })
  if (!(await (await import('./taskGate.js')).taskNeeded(db, { profileId: p.id, workflowId: 'musaned_add_candidate', by, log })).ok) return false
  const { seal } = await import('./accountVault.js')
  const now = new Date().toISOString()
  await db('automation_queue').insert({
    profile_id: p.id, workflow_id: 'musaned_add_candidate', account_id: acct.id, status: 'pending', current_step: 0,
    context: seal(JSON.stringify({ musaned_username: acct.username, musaned_password: acct.password, musaned_name: acct.name, account_id: acct.id })),
    log: JSON.stringify([{ ts: Date.now(), level: 'info', msg: why }]), created_at: now, updated_at: now,
  })
  log(`[first-stage] ✓ Musaned: Add candidate queued for ${p.full_name} (#${p.id}) — ${why}`)
  import('./worker.js').then(({ drainQueue }) => drainQueue(db).catch(() => {})).catch(() => {})
  return true
}
