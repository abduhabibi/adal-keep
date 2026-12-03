/**
 * Adal Keep Admin — "Open until" (the owner, 2026-12-03). Each agency's date: +1 / +3 / +6 / +12 months, an exact date,
 * never ends, or never lock; signed with Adal's licence key (~/.adal-keep/update-signing.pem, never regenerated) into
 * licenses/<main PC>.clock.json. Its PCs read it within about a minute (and copy it to each other on the LAN).
 * Next to each agency: the 5-digit code of each choice, changing every 30 s — given on the phone, it opens the agency's
 * PCs with no internet (adal-keep-backend services/openClock.js checks it). The agency's secret is made here once and
 * kept in its signed file. Lock / Unlock are not touched.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'

export function clockApi({ sb, SIGNING, mainAgencies, nudgePc = async () => {}, C, signManifest, canonical }) {
  const pathOf = (pc) => `/storage/v1/object/adal-updates/licenses/${pc}.clock.json`
  // (Signed with this panel's own key: the demo and the tests, like the licences.)
  const ownKeyOk = (file) => {
    try { return crypto.verify(null, Buffer.from(canonical(C.clockPart(file.clock))), crypto.createPublicKey(fs.readFileSync(SIGNING, 'utf8')), Buffer.from(String(file.signature || ''), 'base64')) } catch { return false }
  }
  /** The agency's clock as signed now, or null (none yet). Not readable now → an error (nothing is written over it). */
  async function read(pc) {
    let file
    try { file = await sb('GET', `${pathOf(pc)}?t=${Date.now()}`) } catch (e) {
      if (/not.?found/i.test(e.message)) return null
      throw new Error(`The date of PC ${pc} could not be read now (${e.message}): nothing was changed.`)
    }
    const c = C.verifyClock(file) || (file?.clock && ownKeyOk(file) ? C.clockPart(file.clock) : null)
    if (!c) throw new Error(`The date of PC ${pc} on the server is not signed by Adal: nothing was changed.`)
    return c
  }
  async function write(pc, c) {
    if (!fs.existsSync(SIGNING)) throw new Error('The signing key (~/.adal-keep/update-signing.pem) is not on this PC: dates can only be set on Adal\'s PC.')
    const clock = C.clockPart({ ...c, pc, set_at: new Date().toISOString() })
    const signature = signManifest(clock, fs.readFileSync(SIGNING, 'utf8'))
    await sb('POST', pathOf(pc), Buffer.from(JSON.stringify({ clock, signature })), { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
    await nudgePc(pc).catch(() => {})
    return clock
  }
  const view = (c, now = Date.now()) => c ? {
    until: c.until, never: c.until == null, never_lock: c.never_lock, set_at: c.set_at,
    ...(c.secret ? C.codesNow(c.secret, now) : {}),
  } : null
  return {
    routes: {
      // Every agency with its date and its codes now.
      'GET /api/clock/list': async () => {
        const out = []
        for (const a of (await mainAgencies()).filter(x => /^\d{6}$/.test(x.pc_number || ''))) {
          let c = null, error = null
          try { c = await read(a.pc_number) } catch (e) { error = e.message }
          out.push({ id: a.id, name: a.name, pc: a.pc_number, first_seen: a.first_seen, clock: view(c), error })
        }
        return { now: Date.now(), agencies: out }
      },
      // { pc, months: 1|3|6|12 } | { pc, until: 'YYYY-MM-DD' } | { pc, never: true } | { pc, never_lock: true|false }
      'POST /api/clock/set': async (q, b) => {
        const pc = String(b.pc || '')
        if (!/^\d{6}$/.test(pc)) throw new Error('bad PC number')
        const had = (await read(pc)) || {}
        const c = { ...had, secret: had.secret || crypto.randomBytes(20).toString('hex') }
        const now = Date.now()
        if ([1, 3, 6, 12].includes(Number(b.months))) c.until = C.addMonths(Math.max(Number(had.until) || 0, now), Number(b.months))
        else if (b.until) { const t = Date.parse(`${String(b.until).slice(0, 10)}T00:00:00Z`); if (!t) throw new Error('bad date'); c.until = t }
        else if (b.never === true) c.until = null
        else if (typeof b.never_lock === 'boolean') c.never_lock = b.never_lock
        else throw new Error('Choose +1, +3, +6, +12 months, a date, never ends or never lock')
        if (c.until === undefined) c.until = had.until ?? null
        return { ok: true, clock: view(await write(pc, c)) }
      },
    },
  }
}
