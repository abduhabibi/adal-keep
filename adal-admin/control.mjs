/**
 * control.mjs — the owner's control room (2026-12-03: "make Adal Admin the owner's control room"): every agency on one
 * screen — its PCs with the version on each and when each was last seen, the last backup, robot runs done / failed, and
 * the usage the owner asked for (girls added, CVs made, robot runs, WhatsApp sends, active employees) for today, the
 * last 7 days and the last 30 days, plus the online storage each agency uses. Read only.
 *
 * Built from what the PCs already send (keep_meta): "/_pc" (every PC, every minute), "/_tower/report" (every PC's
 * report, every 5 minutes: version, name, failed runs), "/_backup", "/_usage" (with its daily summary since
 * ADAL_USAGE_SUMMARY). The storage needs supabase/keep-storage-use.sql once; without it the column says so.
 * Off: ADAL_ADMIN_CONTROL_ROOM=0.
 */
export const controlOn = (env = process.env) => env.ADAL_ADMIN_CONTROL_ROOM !== '0'
const DAY = 86400e3
const dayStr = (t) => new Date(t).toLocaleDateString('en-CA')

/** The usage features the control room counts (adal-keep-backend featureUse.js names). */
export const COUNTED = {
  girls: ['Profile added'],
  cvs: ['CV made'],
  wa_sends: ['CV sent to an agent on WhatsApp', 'WhatsApp to many'],
}
// Robots-group features that are not runs (person's clicks, accounts).
const NOT_RUNS = new Set(['Robot needed a person (captcha, code, Save)', 'Robot paused, resumed or cancelled', 'Site accounts'])

/** The days of each window, as local day strings: today, last 7 days, last 30 days. */
export function windows(now = Date.now()) {
  const days = (n) => Array.from({ length: n }, (_, i) => dayStr(now - i * DAY))
  return { today: days(1), week: days(7), month: days(30) }
}
const sumDays = (d, list) => list.reduce((n, day) => n + (Number(d?.[day]) || 0), 0)
const per = (fn, W) => ({ today: fn(W.today), week: fn(W.week), month: fn(W.month) })

/** One agency's usage numbers from its /_usage reports (several accounts: added up). */
export function usageNumbers(reports, now = Date.now()) {
  const W = windows(now)
  const features = new Map()
  const runs = {}, active = {}
  for (const r of reports.filter(Boolean)) {
    for (const f of r.features || []) {
      const x = features.get(f.f) || { g: f.g, d: {} }
      for (const [day, n] of Object.entries(f.d || {})) x.d[day] = (x.d[day] || 0) + n
      features.set(f.f, x)
    }
    for (const [day, v] of Object.entries(r.summary?.runs || {})) { const d = runs[day] ||= { done: 0, failed: 0 }; d.done += v.done || 0; d.failed += v.failed || 0 }
    for (const [day, n] of Object.entries(r.summary?.active || {})) active[day] = Math.max(active[day] || 0, n)   // the same people on two PCs
  }
  const of = (names) => (list) => names.reduce((n, f) => n + sumDays(features.get(f)?.d, list), 0)
  const robotNames = [...features].filter(([f, x]) => x.g === 'Robots' && !NOT_RUNS.has(f)).map(([f]) => f)
  const hasSummary = Object.keys(runs).length > 0
  return {
    girls: per(of(COUNTED.girls), W),
    cvs: per(of(COUNTED.cvs), W),
    wa_sends: per(of(COUNTED.wa_sends), W),
    robot_runs: per(hasSummary ? (l => l.reduce((n, d) => n + (runs[d]?.done || 0) + (runs[d]?.failed || 0), 0)) : of(robotNames), W),
    runs_done: hasSummary ? per(l => l.reduce((n, d) => n + (runs[d]?.done || 0), 0), W) : null,
    runs_failed: hasSummary ? per(l => l.reduce((n, d) => n + (runs[d]?.failed || 0), 0), W) : null,
    // Active employees in a window: the busiest day's count (no names are sent, so people are not added up across days).
    active: Object.keys(active).length ? per(l => Math.max(0, ...l.map(d => active[d] || 0)), W) : null,
  }
}

/**
 * The control room's rows.
 * agencies: mainAgencies() ({ id, name, pc_number, ids, last_seen, banned }); devices: keep_devices rows
 * ({ user_id, agency_id, name }); meta: keep_meta rows ({ agency_id, key, data, updated_at }); storage: { agency_id: { bytes, files } } | null.
 */
export function buildRoom({ agencies, devices = [], meta = [], storage = null, now = Date.now() }) {
  const byId = new Map()
  for (const m of meta) { const o = byId.get(m.agency_id) || {}; o[m.key] = { ...(m.data || {}), _at: m.updated_at }; byId.set(m.agency_id, o) }
  return agencies.map(a => {
    const own = new Set(a.ids || [a.id])
    const companions = devices.filter(d => own.has(d.agency_id) && !own.has(d.user_id))
    const accounts = [...own, ...companions.map(d => d.user_id)]
    const pcs = accounts.map(id => {
      const m = byId.get(id) || {}, rep = m['/_tower/report'], beat = m['/_pc'], dev = companions.find(d => d.user_id === id)
      const seen = [beat?.at, rep?.at, beat?._at].filter(Boolean).sort().pop() || null
      if (!seen && !rep) return null
      return {
        id, name: rep?.pc_name || dev?.name || beat?.name || (own.has(id) ? 'Office PC' : 'PC'), pc_number: rep?.pc_number || beat?.pc || null,
        role: rep?.role || (dev ? 'companion' : 'main'), version: rep?.version || beat?.version || null, last_seen: seen,
        online: !!seen && now - Date.parse(seen) < 10 * 60e3, failed_today: (rep?.runs_failed || []).length,
        // Errors first seen in the last 24 h (its report's groups) and its last freeze: the alerts (report.mjs).
        new_errors: (rep?.errors || []).filter(e => Date.parse(e.first) > now - DAY).map(e => ({ source: e.source, line: String(e.line || '').slice(0, 200), first: e.first, today: e.today || 0 })),
        freeze: rep?.freeze?.at ? rep.freeze : null,
      }
    }).filter(Boolean).sort((x, y) => String(y.last_seen).localeCompare(String(x.last_seen)))
    const backups = accounts.map(id => byId.get(id)?.['/_backup']).filter(Boolean)
    const lastBackup = backups.map(b => b.at || (b.history || []).slice(-1)[0]?.at).filter(Boolean).sort().pop() || null
    const st = storage ? accounts.reduce((s, id) => ({ bytes: s.bytes + (storage[id]?.bytes || 0), files: s.files + (storage[id]?.files || 0) }), { bytes: 0, files: 0 }) : null
    return {
      id: a.id, name: a.name, pc_number: a.pc_number || null, banned: !!a.banned,
      last_seen: pcs[0]?.last_seen || a.last_seen || null, online: pcs.some(p => p.online),
      versions: [...new Set(pcs.map(p => p.version).filter(Boolean))],
      pcs, last_backup: lastBackup, backup_old: !lastBackup || now - Date.parse(lastBackup) > 3 * DAY,
      usage: usageNumbers(accounts.map(id => byId.get(id)?.['/_usage']), now),
      storage: st,
    }
  })
}

export function controlApi({ rest, mainAgencies }) {
  async function storageUse() {
    try {
      const rows = await rest('POST', 'rpc/keep_admin_storage_use', {})
      return Object.fromEntries((rows || []).map(r => [r.agency_id, { bytes: Number(r.bytes) || 0, files: Number(r.files) || 0 }]))
    } catch { return null }
  }
  async function room() {
    const agencies = await mainAgencies()
    const ids = agencies.flatMap(a => a.ids || [a.id])
    if (!ids.length) return { on: true, agencies: [], storage_ready: false }
    const devices = await rest('GET', `keep_devices?agency_id=in.(${ids.join(',')})&revoked=eq.false&select=user_id,agency_id,name`).catch(() => [])
    const all = [...ids, ...(devices || []).map(d => d.user_id)]
    const keys = ['/_pc', '/_tower/report', '/_backup', '/_usage'].map(encodeURIComponent).join(',')
    const meta = []
    for (let i = 0; i < all.length; i += 80) meta.push(...(await rest('GET', `keep_meta?agency_id=in.(${all.slice(i, i + 80).join(',')})&key=in.(${keys})&select=agency_id,key,data,updated_at`).catch(() => []) || []))
    const storage = await storageUse()
    return { on: true, at: new Date().toISOString(), storage_ready: !!storage, agencies: buildRoom({ agencies, devices: devices || [], meta, storage }) }
  }
  return {
    room,
    routes: {
      'GET /api/control-room': async () => controlOn() ? room() : { on: false, agencies: [] },
    },
  }
}
