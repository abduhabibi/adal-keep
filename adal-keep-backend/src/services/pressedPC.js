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
    .select('id', 'pause_reason', 'created_at', 'updated_at').catch(() => [])
  const mine = new Set(ownNames.map(low)), liveNames = new Set(live.map(d => low(d.name)))
  const done = []
  for (const r of rows) {
    const x = String(r.pause_reason).slice(PRESSED.length).trim()
    if (mine.has(low(x)) || liveNames.has(low(x))) continue   // its robots are there to take it
    // The name typed for a PC we know: its own computer name.
    const hosts = [...new Set(known.filter(p => low(p.name) === low(x)).map(p => hostOf(p.id)).filter(Boolean))]
    if (hosts.length === 1 && low(hosts[0]) !== low(x)) {
      await db('automation_queue').where({ id: r.id, status: 'pending' }).update({ pause_reason: `${PRESSED}${hosts[0]}`, updated_at: new Date(now).toISOString() })   // (its 90 s from now)
      log(`run #${r.id}: "${PRESSED}${x}" → "${PRESSED}${hosts[0]}" (that PC's computer name: its robots take it)`)
      done.push({ id: r.id, from: x, to: hosts[0] })
      continue
    }
    // Nobody answers to it: after 90 s, this PC takes it.
    const since = new Date(r.updated_at || r.created_at || 0).getTime()
    if (now - since < HAND_MS) continue
    await db('automation_queue').where({ id: r.id, status: 'pending' }).update({ pause_reason: null })
    log(`run #${r.id}: no PC's robots answer to "${x}" — this PC takes it`)
    done.push({ id: r.id, from: x, to: null })
  }
  return done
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
