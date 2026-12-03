/**
 * Search everything from one box (the owner, 2026-12-03, #37 — Ctrl+K): girls by name, passport, labour ID or
 * phone; agents (the WhatsApp agents by name or number, and the recruitment offices that chose girls); brokers;
 * employees. Up to 8 of each, one query per kind (five in all). Off: ADAL_SEARCH_ALL=0 → 404.
 */
export const searchAllOn = (env = process.env) => env.ADAL_SEARCH_ALL !== '0'
const err = (msg, status) => Object.assign(new Error(msg), { status })
const has = async (db, t) => db.schema.hasTable(t).catch(() => false)

export async function searchAll(db, q, limit = 8) {
  if (!searchAllOn()) throw err('Search is switched off on this PC', 404)
  const s = String(q || '').trim().slice(0, 80)
  if (s.length < 2) return { girls: [], agents: [], offices: [], brokers: [], employees: [] }
  const like = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, digits = s.replace(/\D/g, '')
  const L = (col) => db.raw(`${col} LIKE ? ESCAPE '\\'`, [like])
  const pcols = new Set((await db.raw('PRAGMA table_info(profiles)')).map(c => c.name))
  const girls = db('profiles').where(w => {
    w.where(L('full_name'))
    for (const c of ['passport_number', 'labor_id', 'national_id']) if (pcols.has(c)) w.orWhere(L(c))
    if (digits.length >= 4 && pcols.has('phone_number')) w.orWhere(db.raw('phone_number LIKE ?', [`%${digits}%`]))
  }).select(['id', 'full_name', 'passport_number', ...(pcols.has('labor_id') ? ['labor_id'] : [])]).orderBy('id', 'desc').limit(limit)
  const agents = (await has(db, 'whatsapp_agents')) ? db('whatsapp_agents').where(w => { w.where(L('name')); if (digits.length >= 4) w.orWhere(db.raw('chat_id LIKE ?', [`%${digits}%`])) }).select('id', 'name', 'chat_id', 'active').orderBy('name').limit(limit) : []
  const offices = pcols.has('musaned_pro') ? db('profiles').where(L('musaned_pro')).groupBy('musaned_pro').select('musaned_pro as name').count('* as girls').orderBy('girls', 'desc').limit(limit) : []
  const brokers = (await has(db, 'brokers')) ? db('brokers').where(L('name')).select('id', 'name').orderBy('name').limit(limit) : []
  const employees = (await has(db, 'users')) ? db('users').where(L('name')).select('id', 'name').orderBy('name').limit(limit) : []
  const [g, a, o, b, e] = await Promise.all([girls, agents, offices, brokers, employees])
  return {
    girls: g,
    agents: a.map(x => ({ id: x.id, name: x.name, number: String(x.chat_id || '').replace(/@.*$/, ''), active: !!x.active })),
    offices: o.map(x => ({ name: x.name, girls: Number(x.girls) })),
    brokers: b, employees: e,
  }
}
