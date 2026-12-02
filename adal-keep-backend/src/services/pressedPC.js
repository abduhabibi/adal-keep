/**
 * pressedPC.js — a run pressed at another office PC works on THAT PC (worker.pressedElsewhere), so its tag must name
 * that PC the way its own robots know themselves: its computer name (2026-12-02, DESKTOP-10RD4GN: three Add-candidate
 * runs tagged "Pressed on Office PC" — the name typed when the PC was let in — no robots answer to it, and with the
 * chooser off they waited for ever: 3 hours, and from 2026-11-28).
 *
 *   - The tag: the PC's own computer name, as its adal-companion announces its robot browser (the access record by
 *     its id → that announcement); an agency peer's own name; only then the name typed at its approval.
 *   - Every 30 s on the PC that holds the queue: a run "Pressed on X" that no PC's robots answer to — X not this PC,
 *     not a PC announced now — is put right: X is the name typed for a PC we know by id → its computer name (its
 *     robots take it there); else, after 90 s, this PC (whose window served the press) takes it. Old stuck ones too.
 * Off: ADAL_PRESSED_BY_HOST=0 (the tag as before) / ADAL_PRESSED_RESCUE=0 (no putting right).
 */
import os from 'os'

export const PRESSED = 'Pressed on '
export const HAND_MS = 90000
const low = (s) => String(s || '').trim().toLowerCase()

/** The name a press is tagged with (pcAccess: networkGate's record of the PC that pressed). */
export async function pressedName(pcAccess) {
  if (!pcAccess) return ''
  if (process.env.ADAL_PRESSED_BY_HOST !== '0') {
    try {
      const host = (await import('./remoteBrowsers.js')).nameOf(pcAccess.id)
      if (host) return String(host).slice(0, 60)
    } catch {}
  }
  return String(pcAccess.name || '').slice(0, 60)
}

/**
 * One look at the queue. ownNames: this PC's; live: the PCs announced now [{ id, name }]; known: the access records
 * [{ id, name }]; hostOf(id): the computer name a PC announced (any time). → [{ id, from, to }] (to null: taken here).
 */
export async function rescueRound(db, { now = Date.now(), ownNames, live, known, hostOf, log = (m) => console.log('[pressed] ' + m) } = {}) {
  const rows = await db('automation_queue').where('status', 'pending').where('pause_reason', 'like', `${PRESSED}%`)
    .select('id', 'pause_reason', 'created_at', 'updated_at', 'context').catch(() => [])
  const mine = new Set(ownNames.map(low)), liveNames = new Set(live.map(d => low(d.name)))
  const done = []
  for (const r of rows) {
    const x = String(r.pause_reason).slice(PRESSED.length).trim()
    if (mine.has(low(x)) || liveNames.has(low(x))) continue   // its robots are there to take it
    const ctx = await contextOf(r.context)
    // The PC it was pressed on: by the id it was pressed with (pressed_pc / on_device), by the name it was let in with
    // (its announcement says both), by the access records; → its own computer name.
    const ids = [ctx.pressed_pc, ctx.on_device].filter(Boolean).map(String)
    const one = (list) => { const u = [...new Set(list.filter(Boolean))]; return u.length === 1 ? u : [] }
    const ways = [
      () => ids.map(hostOf),
      () => live.filter(d => low(d.typed) === low(x)).map(d => d.name),
      () => known.filter(p => low(p.name) === low(x)).map(p => hostOf(p.id)),
      // (Let in by one record, announcing by another — an agency peer's: the same address.)
      () => live.filter(d => d.ip && known.some(p => low(p.name) === low(x) && [p.last_ip, p.ip].map(a => String(a || '').replace(/^::ffff:/, '')).includes(d.ip))).map(d => d.name),
    ]
    let hosts = []
    for (const w of ways) if ((hosts = one(w())).length) break
    if (hosts.length === 1 && low(hosts[0]) !== low(x)) {
      await db('automation_queue').where({ id: r.id, status: 'pending' }).update({ pause_reason: `${PRESSED}${hosts[0]}`, updated_at: new Date(now).toISOString() })   // (its 90 s from now)
      log(`run #${r.id}: "${PRESSED}${x}" → "${PRESSED}${hosts[0]}" (that PC's computer name: its robots take it)`)
      done.push({ id: r.id, from: x, to: hosts[0] })
      continue
    }
    // Nobody answers to it: after 90 s, this PC takes it.
    const since = new Date(r.updated_at || r.created_at || 0).getTime()
    if (now - since < HAND_MS) continue
    // Taken here, in this PC's own browser: never that PC's browser driven from here (its own robots work in it).
    const own = { pause_reason: null }
    if (ctx.on_device && process.env.ADAL_PRESSED_OWN_BROWSER !== '0') {
      delete ctx.on_device; delete ctx.helped_by
      try { own.context = (await import('./accountVault.js')).seal(JSON.stringify(ctx)) } catch {}
    }
    await db('automation_queue').where({ id: r.id, status: 'pending' }).update(own)
    log(`run #${r.id}: no PC's robots answer to "${x}" — this PC takes it, in its own browser`)
    done.push({ id: r.id, from: x, to: null })
  }
  return done
}

async function contextOf(v) {
  if (!v) return {}
  try { return JSON.parse(v) } catch {}
  try { return JSON.parse((await import('./accountVault.js')).open(v) || '{}') } catch { return {} }
}

let timer = null
export function startPressedRescue(db) {
  if (timer || process.env.ADAL_PRESSED_RESCUE === '0') return
  const go = async () => {
    try {
      if ((await import('./mainPC.js')).isFollower()) return
      const RB = await import('./remoteBrowsers.js'), NG = await import('./networkGate.js')
      await rescueRound(db, { ownNames: [process.env.ADAL_PC_NAME, os.hostname()].filter(Boolean), live: RB.liveDevices(), known: NG.list(), hostOf: RB.nameOf })
    } catch (e) { console.warn('[pressed]', e.message) }
  }
  // First after 70 s (the PCs announce themselves every minute), then every 30 s.
  setTimeout(() => { go(); timer = setInterval(go, 30000); timer.unref?.() }, 70000).unref?.()
  timer = true
}
