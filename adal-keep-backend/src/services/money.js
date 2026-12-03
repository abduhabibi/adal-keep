/**
 * Money per girl (the owner, 2026-12-03): what she cost (broker commission, medical fee, Musaned fee, other
 * costs — the kinds can be renamed, added and put away), what the agent paid for her, and the profit, each per
 * currency. Only a role with "see money" sees or changes any of it (Admin always): checked here on the server,
 * so a hidden box is never the only thing in the way. Lines are put away (deleted_at), never wiped.
 * Off: ADAL_MONEY=0 — no routes answer (404), no "see money" toggle, the pages show nothing of it.
 */
import crypto from 'crypto'

export const moneyOn = (env = process.env) => env.ADAL_MONEY !== '0'
const err = (msg, status) => Object.assign(new Error(msg), { status })
const r2 = (n) => Math.round(Number(n) * 100) / 100
const cur = (c) => (String(c || 'ETB').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) || 'ETB')

/** May this caller see money? Throws 404 switched off, 403 without the toggle. */
export async function mayMoney(db, req) {
  if (!moneyOn()) throw err('Money is switched off on this PC', 404)
  const { permsFor } = await import('./staffRoles.js')
  const { perms, user } = await permsFor(db, req)
  if (!perms?.see_money) throw err('Your role cannot see money. Ask the admin.', 403)
  return user
}
const hasTables = async (db) => (await db.schema.hasTable('money_lines').catch(() => false)) && (await db.schema.hasTable('money_types').catch(() => false))

export async function types(db, { all = false } = {}) {
  if (!(await hasTables(db))) return []
  let q = db('money_types').orderBy('sort').orderBy('name')
  if (!all) q = q.where('active', 1)
  return (await q).map(t => ({ ...t, active: !!t.active }))
}
export async function saveType(db, id, body = {}) {
  const name = String(body.name ?? '').trim().slice(0, 80)
  const now = new Date().toISOString()
  if (!id) {
    if (!name) throw err('Type the name', 400)
    const kind = body.kind === 'income' ? 'income' : 'cost'
    const sort = ((await db('money_types').max('sort as m').first())?.m || 0) + 1
    const row = { id: crypto.randomUUID(), name, kind, sort, active: 1, updated_at: now }
    await db('money_types').insert(row)
    return row
  }
  const old = await db('money_types').where('id', id).first()
  if (!old) throw err('No such kind of money', 404)
  const patch = { updated_at: now }
  if (name) patch.name = name
  if (body.active !== undefined) patch.active = body.active ? 1 : 0
  await db('money_types').where('id', id).update(patch)
  return { ...old, ...patch }
}

/** Totals of some lines: { currency: { cost, income, profit } }. */
export function totalsOf(lines, kinds) {
  const out = {}
  for (const l of lines) {
    const k = kinds.get(l.type_id) || 'cost'
    const t = (out[l.currency] ||= { cost: 0, income: 0, profit: 0 })
    t[k] = r2(t[k] + Number(l.amount || 0))
    t.profit = r2(t.income - t.cost)
  }
  return out
}

export async function ofProfile(db, profileId) {
  const id = Number(profileId)
  if (!(await hasTables(db))) return { lines: [], totals: {} }
  const [lines, ts] = await Promise.all([
    db('money_lines').where('profile_id', id).whereNull('deleted_at').orderBy('created_at'),
    types(db, { all: true }),
  ])
  const names = new Map(ts.map(t => [t.id, t])), kinds = new Map(ts.map(t => [t.id, t.kind]))
  return { lines: lines.map(l => ({ ...l, type_name: names.get(l.type_id)?.name || '—', kind: kinds.get(l.type_id) || 'cost' })), totals: totalsOf(lines, kinds) }
}

export async function addLine(db, profileId, body = {}, by = '') {
  const id = Number(profileId)
  if (!(await db('profiles').where('id', id).first('id'))) throw err('Profile not found', 404)
  const type = await db('money_types').where('id', String(body.type_id || '')).first()
  if (!type) throw err('Choose the kind of money', 400)
  const amount = Number(String(body.amount ?? '').replace(/[, ]/g, ''))
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw err('Type the amount (a number above 0)', 400)
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || '')) ? body.day : new Date().toISOString().slice(0, 10)
  const row = { id: crypto.randomUUID(), profile_id: id, type_id: type.id, amount: r2(amount), currency: cur(body.currency), note: String(body.note || '').trim().slice(0, 300), day, by: String(by || '').slice(0, 120), created_at: new Date().toISOString(), deleted_at: null }
  await db('money_lines').insert(row)
  return row
}
export async function removeLine(db, lineId) {
  const n = await db('money_lines').where('id', String(lineId)).whereNull('deleted_at').update({ deleted_at: new Date().toISOString() })
  if (!n) throw err('No such line', 404)
  return { ok: true }
}

/**
 * Every girl's totals (the reports page and the money export): one query for the lines, one for the names.
 * from / to (YYYY-MM-DD) limit the lines by their day.
 */
export async function perGirl(db, { from, to } = {}) {
  if (!(await hasTables(db))) return []
  let q = db('money_lines').whereNull('deleted_at')
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) q = q.where('day', '>=', from)
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) q = q.where('day', '<=', to)
  const [lines, ts] = await Promise.all([q.select('profile_id', 'type_id', 'amount', 'currency'), types(db, { all: true })])
  const kinds = new Map(ts.map(t => [t.id, t.kind]))
  const by = new Map()
  for (const l of lines) { if (!by.has(l.profile_id)) by.set(l.profile_id, []); by.get(l.profile_id).push(l) }
  const ids = [...by.keys()]
  const names = new Map()
  for (let i = 0; i < ids.length; i += 500) for (const p of await db('profiles').whereIn('id', ids.slice(i, i + 500)).select('id', 'full_name', 'passport_number')) names.set(p.id, p)
  return ids.map(id => ({ profile_id: id, full_name: names.get(id)?.full_name || `#${id}`, passport_number: names.get(id)?.passport_number || '', totals: totalsOf(by.get(id), kinds) }))
}
