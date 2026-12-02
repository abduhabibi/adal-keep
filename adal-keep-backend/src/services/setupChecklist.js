/**
 * The new agency's setup checklist (final-day review, 2026-12-02): what an agency needs before the office lives on
 * Adal Keep — its details, the portal accounts, the employees, WhatsApp, the backup, the PCs — each done or not, with
 * the Settings tab that does it. Read only: nothing here changes anything. Each check is on its own: one that cannot
 * be read says "not known" and the others still show.
 *
 * Off: ADAL_SETUP_CHECKLIST=0 (the route says { on: false }; the window shows nothing) / adal-off "setup-checklist".
 */
export const setupChecklistOn = () => process.env.ADAL_SETUP_CHECKLIST !== '0'

const PORTAL_TABLES = { musaned_accounts: 'Musaned', lmis_accounts: 'LMIS', tasheer_accounts: 'Tasheer', visa_accounts: 'Enjaz', insurance_accounts: 'Insurance' }
const DAY = 24 * 3600 * 1000
const count = async (q) => Number(Object.values((await q.count({ n: '*' }).first()) || {})[0] || 0)

export const CHECKS = {
  async agency(db) {
    const c = await db('companies').first('name', 'phone1', 'phone2', 'phone3')
    const missing = [!c?.name && 'name', !(c?.phone1 || c?.phone2 || c?.phone3) && 'phone'].filter(Boolean)
    return { done: !missing.length, detail: missing.length ? `Missing: ${missing.join(', ')}` : c.name }
  },
  async portals(db) {
    const have = []
    for (const [t, name] of Object.entries(PORTAL_TABLES)) {
      if (!(await db.schema.hasTable(t))) continue
      if (await count(db(t))) have.push(name)
    }
    return { done: have.length > 0, detail: have.length ? have.join(', ') : 'No portal account yet' }
  },
  async employees(db) {
    const n = await count(db('users'))
    return { done: n >= 2, detail: n >= 2 ? `${n} people` : 'Only the owner — add the staff who use Adal Keep' }
  },
  async whatsapp() {
    const w = await import('./whatsapp.js')
    if (w.allStates().some(s => s.status === 'ready')) return { done: true, detail: 'Connected' }
    if (w.lastNumber(w.keyOf())) return { done: true, detail: 'Linked (not connected right now)' }
    return { done: false, detail: 'Not linked yet' }
  },
  async backup() {
    const { getConfig } = await import('./telegramBackup.js')
    const c = getConfig()
    if (!c.enabled) return { done: false, detail: 'Backup is switched off' }
    if (!c.last_ok) return { done: false, detail: 'No backup made yet' }
    const old = Date.now() - new Date(c.last_ok).getTime() > 3 * DAY
    return { done: !old, detail: `Last backup ${String(c.last_ok).slice(0, 10)}${old ? ' — over 3 days ago' : ''}` }
  },
  async pcs(db) {
    if (!(await db.schema.hasTable('sync_pcs'))) return { done: true, optional: true, detail: 'This PC only' }
    const rows = await db.raw('SELECT revoked_at FROM sync_pcs')
    const n = (Array.isArray(rows) ? rows : []).filter(r => !r.revoked_at).length
    return { done: true, optional: true, detail: n > 1 ? `${n} PCs work together` : 'This PC only (other office PCs can join)' }
  },
}

const ITEMS = [
  ['agency', 'Agency details', 'agency'],
  ['portals', 'Portal accounts', 'portals'],
  ['employees', 'Employees', 'employees'],
  ['whatsapp', 'WhatsApp', 'portals'],
  ['backup', 'Backup', 'backup'],
  ['pcs', 'Office PCs', 'pcs'],
]

export async function setupChecklist(db) {
  const items = []
  for (const [key, title, tab] of ITEMS) {
    let r
    try { r = await CHECKS[key](db) } catch { r = { done: false, unknown: true, detail: 'Not known right now' } }
    items.push({ key, title, tab, done: !!r.done, optional: !!r.optional, unknown: !!r.unknown, detail: r.detail || '' })
  }
  return { on: true, items, done: items.filter(i => i.done).length, total: items.length }
}
