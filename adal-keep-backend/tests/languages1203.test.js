// The labels of the pages added 2026-12-03 (money, reports, Excel, search) in Amharic and Arabic: the right
// script, government terms kept, no clash with an earlier label, shown on; off (?adal_off=labels1203) English.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const LIB = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-keep-frontend', 'src', 'lib')).href
const ETHIOPIC = /[ሀ-፿]/, ARABIC = /[؀-ۿ]/
const { LABELS_1203 } = await import(`${LIB}/i18n/labels-1203.js`)
const { LABELS_1202 } = await import(`${LIB}/i18n/labels-1202.js`)
const { LABELS } = await import(`${LIB}/i18n/labels.js`)
const { AR_FROM_ENGLISH } = await import(`${LIB}/i18n/ar-from-english.js`)

test('Amharic and Arabic in their own script; Musaned, Excel kept', () => {
  for (const [en, am, ar] of LABELS_1203) {
    assert.match(am, ETHIOPIC, en); assert.match(ar, ARABIC, en)
    for (const g of ['Musaned', 'Excel']) if (en.includes(g)) { assert.ok(am.includes(g), `${en} am`); assert.ok(ar.includes(g), `${en} ar`) }
  }
  const before = new Map([...AR_FROM_ENGLISH, ...[...LABELS_1202, ...LABELS].map(l => [l[0], l[2]])])
  assert.deepEqual(LABELS_1203.filter(([en, , ar]) => before.has(en) && before.get(en) !== ar).map(l => l[0]), [])
})
test('shown on; off: English', async () => {
  const m = await import(`${LIB}/i18n.js?on3`)
  assert.equal(m.translateText('Reports', 'ar'), 'التقارير'); assert.equal(m.translateText('Profit', 'am'), 'ትርፍ')
  globalThis.localStorage = { getItem: (k) => (k === 'adal-off' ? 'labels1203' : null), setItem() {} }
  try { const o = await import(`${LIB}/i18n.js?off3`); assert.equal(o.translateText('Reports', 'ar'), 'Reports'); assert.equal(o.translateText('By agent', 'ar'), 'حسب الوكيل') }
  finally { delete globalThis.localStorage }
})
