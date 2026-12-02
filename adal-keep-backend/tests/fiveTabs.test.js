// The Profiles page's five tabs (adal-keep-frontend lib/simpleActions.js; the owner, 2026-12-02): CV · Musaned ·
// Selected · Wafid · Robots — every girl in exactly one, so the counts add up to all of them; Robots every one past
// Wafid FIT; the WhatsApp girls (on Musaned, not chosen) in Musaned; an UNFIT girl stays on Wafid.
import test from 'node:test'
import assert from 'node:assert/strict'

const F = await import('../../adal-keep-frontend/src/lib/simpleActions.js')
const P = await import('../../adal-keep-frontend/src/lib/phase.js')

test('five tabs: each girl in one, the counts add up', () => {
  assert.deepEqual(F.FIVE.map(([, l]) => l), ['CV', 'Musaned', 'Selected', 'Wafid', 'Robots'])
  const after = P.AFTER
  const girls = [
    [{}, {}],                                                         // cv
    [{ cv: 'done' }, {}],                                             // musaned
    [{ cv: 'done', musaned: 'waiting' }, {}],                         // waiting (WhatsApp) → Musaned
    [{ cv: 'done', musaned: 'done', selected: 'done' }, {}],          // selected
    [{ cv: 'done', musaned: 'done', selected: 'done' }, { status: 'medical_applied' }],   // wafid
    [{ cv: 'done', musaned: 'done' }, { status: 'medical_rejected' }],                    // UNFIT → wafid
    [{ selected: 'done' }, { status: 'medical_fit' }],                                    // lmis → robots
    [{ selected: 'done', fmol: 'done' }, { status: 'medical_fit' }],                      // epro → robots
    [{ selected: 'done', epro: 'done' }, { status: 'medical_fit' }],                      // tasheer → robots
    [{ selected: 'done', epro: 'done', tasheer: 'done', insurance: 'done', embassy: 'done', police: 'done' }, { status: 'medical_fit' }],   // ready → robots
  ]
  const phases = girls.map(([s, p]) => P.phaseOf(s, p, after))
  assert.deepEqual(phases.map(F.fiveOf), ['cv', 'musaned', 'musaned', 'selected', 'wafid', 'wafid', 'robots', 'robots', 'robots', 'robots'])
  const c = F.fiveCounts(phases)
  assert.deepEqual(c, { cv: 1, musaned: 2, selected: 1, wafid: 2, robots: 4 })
  assert.equal(Object.values(c).reduce((a, b) => a + b, 0), girls.length, 'the counts add up to every girl')
  // Every phase there is lands in one of the five.
  for (const [k] of [...P.FIRST, ...after.map(([, k]) => [k]), P.READY]) assert.ok(F.FIVE.some(([t]) => t === F.fiveOf(k)), k)
  // Robots: exactly the girls the clean AI actions are for (Wafid FIT).
  for (const ph of phases) assert.equal(F.fiveOf(ph) === 'robots', F.wafidFit(ph), ph)
})
