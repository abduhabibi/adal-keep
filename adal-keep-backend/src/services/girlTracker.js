/**
 * The girl tracker (the owner, 2026-12-03: "add everything, test every one"). Each part with its own switch:
 *   (10) stagetimes  ADAL_STAGE_TIMES=0   when each of her steps started; "waiting longest"; "in Musaned 12 days" past
 *                                          the days set per step in Settings (settings key girl_stage_days)
 *   (11) afterwafid  ADAL_AFTER_WAFID=0   visa, contract, ticket & flight, arrival, then 90 days of follow-up calls
 *   (12) expiries    ADAL_EXPIRIES=0      Wafid result, visa, certificate of competence, training: red / amber lines
 *   (13) countrydocs ADAL_COUNTRY_DOCS=0  what each country needs (settings key girl_country_docs), ticked per girl
 *   (18) dupnamedob  ADAL_DUP_NAME_DOB=0  the same girl by her name + date of birth
 *   (19) family      ADAL_FAMILY=0        her family contact and consent
 * Her steps (phases) are worked out by the window (lib/phase.js); the window tells the server what it saw and the
 * server keeps when it first saw each new one. Everything lives in its own tables (migration 075).
 */
export const PARTS = { arrived: 'ADAL_ARRIVED', stagetimes: 'ADAL_STAGE_TIMES', afterwafid: 'ADAL_AFTER_WAFID', expiries: 'ADAL_EXPIRIES', countrydocs: 'ADAL_COUNTRY_DOCS', dupnamedob: 'ADAL_DUP_NAME_DOB', family: 'ADAL_FAMILY' }
export const partOn = (k) => process.env[PARTS[k]] !== '0'
// Her page's panels (Steps, After Wafid, Dates, Documents, Family) are hidden (the owner 2026-12-03: "remove all things
// you added … just show the steps through the curved lines"): back only with ADAL_GIRL_PANEL=1. The data and routes stay.
export const partsOn = () => ({ ...Object.fromEntries(Object.keys(PARTS).map(k => [k, partOn(k)])), panel: process.env.ADAL_GIRL_PANEL === '1' })

export const STAGE_DAYS = { cv: 3, musaned: 5, waiting: 14, selected: 5, wafid: 7, lmis: 7, epro: 7, visa: 10, contract: 7, ticket: 10 }
const C = ['Passport', 'Photo', 'Full Body Photo', 'CV', 'Medical (Wafid)', 'Police certificate', 'Certificate of competence (COC)', 'Training certificate']
export const COUNTRY_DOCS = {
  'Saudi Arabia': [...C, 'Musaned contract', 'Visa', 'Insurance', 'Ticket'],
  UAE: [...C, 'Entry permit', 'Labour contract', 'Ticket'],
  Jordan: [...C, 'Work permit', 'Labour contract', 'Ticket'],
  Kuwait: [...C, 'Visa', 'Labour contract', 'Ticket'],
  Qatar: [...C, 'Visa', 'Labour contract', 'Ticket'],
  Oman: [...C, 'Visa', 'Labour contract', 'Ticket'],
  Bahrain: [...C, 'Work permit', 'Labour contract', 'Ticket'],
  Lebanon: [...C, 'Work permit', 'Labour contract', 'Ticket'],
}
// Her own details a person may set (girl_info). doc:<name> = '1' for a ticked document.
const AFTER = ['visa_done', 'contract_done', 'ticket_done', 'flight_date', 'arrival_date']
const DATES = ['wafid_result_date', 'visa_expiry', 'coc_expiry', 'training_expiry']
const FAMILY = ['family_name', 'family_relation', 'family_phone', 'consent', 'consent_date', 'consent_note']
const partOfKey = (k) => AFTER.includes(k) ? 'afterwafid' : DATES.includes(k) ? 'expiries' : FAMILY.includes(k) ? 'family' : /^doc:.{1,80}$/.test(k) ? 'countrydocs' : null

const now = () => new Date().toISOString()
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean).sort().join(' ')
const dobKey = (d) => { const m = String(d || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})/) || String(d || '').match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); return !m ? '' : m[1].length === 4 ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }

async function setting(db, key, dflt) {
  const r = await db('settings').where('key', key).first().catch(() => null)
  try { return r?.value ? JSON.parse(r.value) : dflt } catch { return dflt }
}
async function saveSetting(db, key, value) {
  const v = JSON.stringify(value), t = now()
  if (await db('settings').where('key', key).first()) await db('settings').where('key', key).update({ value: v, updated_at: t })
  else await db('settings').insert({ key, value: v, created_at: t, updated_at: t })
}

/** The window saw these phases ({ profileId: phase }): a new one starts now, the one before ends. */
export async function seePhases(db, phases = {}, at = now()) {
  const ids = Object.keys(phases).map(Number).filter(Number.isFinite)
  if (!ids.length) return 0
  const open = new Map()
  for (let i = 0; i < ids.length; i += 500) for (const r of await db('girl_stage_times').whereIn('profile_id', ids.slice(i, i + 500)).whereNull('ended_at')) open.set(r.profile_id, r)
  let n = 0
  for (const id of ids) {
    const stage = String(phases[id] || '').slice(0, 40)
    if (!stage) continue
    const cur = open.get(id)
    if (cur?.stage === stage) continue
    if (cur) await db('girl_stage_times').where('id', cur.id).update({ ended_at: at })
    await db('girl_stage_times').insert({ profile_id: id, stage, started_at: at })
    n++
  }
  return n
}
/** { profileId: { stage, since } } of every girl now. */
export async function stagesNow(db) {
  const out = {}
  for (const r of await db('girl_stage_times').whereNull('ended_at')) out[r.profile_id] = { stage: r.stage, since: r.started_at }
  return out
}

/**
 * Arrived (the owner 2026-12-03: "if the girl has arrived in KSA, I don't have to care about her, so put her in another
 * tab called Arrived"): her arrival date (girl_info arrival_date) set → arrived. She leaves every other tab and list,
 * no robot runs for her, the WhatsApp ready list leaves her out. Undo clears the date; nothing is deleted.
 * Off: ADAL_ARRIVED=0 (no girl counts as arrived).
 */
export async function arrivedIds(db) {
  if (!partOn('arrived')) return new Set()
  try { return new Set((await db('girl_info').where('key', 'arrival_date').whereNot('value', '').whereNotNull('value').select('profile_id')).map(r => Number(r.profile_id))) } catch { return new Set() }
}
export async function isArrived(db, id) {
  if (!partOn('arrived') || !id) return false
  try { return !!(await db('girl_info').where({ profile_id: Number(id), key: 'arrival_date' }).whereNot('value', '').whereNotNull('value').first('id')) } catch { return false }
}

export function girlRoutes(express) {
  const r = express.Router()
  const need = (k) => (req, res, next) => (partOn(k) ? next() : res.status(404).json({ off: k }))
  const by = (req) => { try { return decodeURIComponent(req.get('x-adal-who') || '').slice(0, 80) } catch { return '' } }

  r.get('/girls/arrived', need('arrived'), async (req, res) => res.set('Cache-Control', 'no-store').json([...await arrivedIds(req.app.locals.db)]))
  r.post('/girls/:id/arrived', need('arrived'), async (req, res) => {
    const db = req.app.locals.db, id = Number(req.params.id)
    if (!(await db('profiles').where('id', id).first('id'))) return res.status(404).json({ error: 'No such profile' })
    const value = req.body?.arrived === false ? '' : String(req.body?.date || new Date().toISOString().slice(0, 10)).slice(0, 10)
    const row = { profile_id: id, key: 'arrival_date', value, updated_at: now(), updated_by: by(req) }
    if (await db('girl_info').where({ profile_id: id, key: 'arrival_date' }).first('id')) await db('girl_info').where({ profile_id: id, key: 'arrival_date' }).update(row)
    else await db('girl_info').insert(row)
    res.json({ ok: true, arrived: !!value, date: value })
  })
  r.get('/girls/parts', (req, res) => res.set('Cache-Control', 'no-store').json(partsOn()))

  // (10)
  r.post('/girls/stages', need('stagetimes'), async (req, res) => {
    try { res.json({ ok: true, started: await seePhases(req.app.locals.db, req.body?.phases || {}) }) } catch (e) { res.status(500).json({ error: e.message }) }
  })
  r.get('/girls/stages', need('stagetimes'), async (req, res) => {
    try { res.json({ now: await stagesNow(req.app.locals.db), days: { ...STAGE_DAYS, ...(await setting(req.app.locals.db, 'girl_stage_days', {})) } }) } catch (e) { res.status(500).json({ error: e.message }) }
  })
  r.get('/girls/:id/stages', need('stagetimes'), async (req, res) => {
    try { res.json(await req.app.locals.db('girl_stage_times').where('profile_id', req.params.id).orderBy('started_at')) } catch (e) { res.status(500).json({ error: e.message }) }
  })
  r.get('/girls/settings/stage-days', need('stagetimes'), async (req, res) => res.json({ ...STAGE_DAYS, ...(await setting(req.app.locals.db, 'girl_stage_days', {})) }))
  r.post('/girls/settings/stage-days', need('stagetimes'), async (req, res) => {
    const clean = Object.fromEntries(Object.entries(req.body || {}).filter(([k, v]) => /^[a-z_]{1,30}$/.test(k) && Number(v) > 0 && Number(v) <= 365).map(([k, v]) => [k, Math.round(Number(v))]))
    await saveSetting(req.app.locals.db, 'girl_stage_days', clean); res.json({ ok: true, days: { ...STAGE_DAYS, ...clean } })
  })

  // (11) (12) (13) (19): her details
  r.get('/girls/:id/info', async (req, res) => {
    try {
      const rows = await req.app.locals.db('girl_info').where('profile_id', req.params.id)
      res.json(Object.fromEntries(rows.filter(x => { const p = partOfKey(x.key); return p && partOn(p) }).map(x => [x.key, x.value])))
    } catch (e) { res.status(500).json({ error: e.message }) }
  })
  r.post('/girls/:id/info', async (req, res) => {
    const db = req.app.locals.db, id = Number(req.params.id)
    const set = Object.entries(req.body || {}).filter(([k]) => { const p = partOfKey(k); return p && partOn(p) })
    if (!set.length) return res.status(400).json({ error: 'Nothing to keep' })
    if (!(await db('profiles').where('id', id).first('id'))) return res.status(404).json({ error: 'No such profile' })
    for (const [key, v] of set) {
      const value = v == null ? '' : String(v).slice(0, 2000)
      const row = { profile_id: id, key, value, updated_at: now(), updated_by: by(req) }
      if (await db('girl_info').where({ profile_id: id, key }).first('id')) await db('girl_info').where({ profile_id: id, key }).update(row)
      else await db('girl_info').insert(row)
    }
    res.json({ ok: true, kept: set.map(([k]) => k) })
  })
  // (12) every girl's dates that run out, for the list
  r.get('/girls/expiries', need('expiries'), async (req, res) => {
    const out = {}
    for (const x of await req.app.locals.db('girl_info').whereIn('key', DATES)) (out[x.profile_id] ||= {})[x.key] = x.value
    res.json(out)
  })
  // (11) the follow-up calls
  r.get('/girls/:id/calls', need('afterwafid'), async (req, res) => res.json(await req.app.locals.db('girl_calls').where('profile_id', req.params.id).orderBy('at', 'desc')))
  r.post('/girls/:id/calls', need('afterwafid'), async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 2000)
    if (!note) return res.status(400).json({ error: 'Write what was said' })
    const row = { profile_id: Number(req.params.id), at: now(), by: by(req), note }
    const [cid] = await req.app.locals.db('girl_calls').insert(row)
    res.json({ ok: true, call: { id: cid, ...row } })
  })
  // (13)
  r.get('/girls/settings/country-docs', need('countrydocs'), async (req, res) => res.json(await setting(req.app.locals.db, 'girl_country_docs', COUNTRY_DOCS)))
  r.post('/girls/settings/country-docs', need('countrydocs'), async (req, res) => {
    const b = req.body || {}
    const clean = Object.fromEntries(Object.entries(b).filter(([c, l]) => c.trim() && Array.isArray(l)).map(([c, l]) => [c.trim().slice(0, 60), [...new Set(l.map(x => String(x).trim().slice(0, 80)).filter(Boolean))]]))
    if (!Object.keys(clean).length) return res.status(400).json({ error: 'No country' })
    await saveSetting(req.app.locals.db, 'girl_country_docs', clean); res.json({ ok: true, docs: clean })
  })
  // (18)
  r.get('/girls/same', need('dupnamedob'), async (req, res) => {
    const n = norm(req.query.name), d = dobKey(req.query.dob), self = String(req.query.self || '')
    if (n.split(' ').length < 2 || !d) return res.json([])
    const rows = await req.app.locals.db('profiles').whereNotNull('date_of_birth').select('id', 'full_name', 'date_of_birth', 'passport_number')
    res.json(rows.filter(p => String(p.id) !== self && dobKey(p.date_of_birth) === d && norm(p.full_name) === n).slice(0, 5))
  })
  return r
}
