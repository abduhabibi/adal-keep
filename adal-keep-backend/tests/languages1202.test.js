// The review's labels (2026-12-02): the WhatsApp pages, Profiles, her form, the status board and Settings in
// Amharic and Arabic — the right script, no clash with an earlier label, government terms kept, and off
// (?adal_off=labels1202) everything as before. Pure: the language layer's own translateText.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const LIB = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-keep-frontend', 'src', 'lib')).href
const ETHIOPIC = /[ሀ-፿]/, ARABIC = /[؀-ۿ]/
const { LABELS_1202 } = await import(`${LIB}/i18n/labels-1202.js`)
const { LABELS } = await import(`${LIB}/i18n/labels.js`)
const { AR_FROM_ENGLISH } = await import(`${LIB}/i18n/ar-from-english.js`)

test('every new label has Amharic and Arabic in their own script; government terms stay', () => {
  for (const [en, am, ar] of LABELS_1202) {
    assert.match(am, ETHIOPIC, `Amharic of "${en}"`); assert.match(ar, ARABIC, `Arabic of "${en}"`)
    for (const g of ['Musaned', 'LMIS', 'EPRO', 'Wafid', 'WhatsApp']) if (en.includes(g)) { assert.ok(am.includes(g), `${en}: Amharic lost ${g}`); assert.ok(ar.includes(g), `${en}: Arabic lost ${g}`) }
  }
  const before = new Map([...AR_FROM_ENGLISH, ...LABELS.map(l => [l[0], l[2]])])
  const clash = LABELS_1202.filter(([en, , ar]) => before.has(en) && before.get(en) !== ar).map(l => l[0])
  assert.deepEqual(clash, [], 'an English label already translated otherwise (the earlier one wins, but keep them the same)')
})

test('on: the pages show them; an earlier label of the same English wins', async () => {
  const m = await import(`${LIB}/i18n.js?on`)
  assert.equal(m.translateText('By agent', 'ar'), 'حسب الوكيل')
  assert.equal(m.translateText('By agent', 'am'), 'በወኪል')
  assert.equal(m.translateText('Search a name or passport', 'ar'), 'ابحث بالاسم أو الجواز')
  assert.equal(m.translateText('Save', 'ar'), 'حفظ')
  assert.equal(m.translateText('By agent', 'en'), 'By agent')
})

test('off (?adal_off=labels1202): these stay in English, the earlier labels as before', async () => {
  globalThis.localStorage = { getItem: (k) => (k === 'adal-off' ? 'labels1202' : null), setItem() {} }
  try {
    const m = await import(`${LIB}/i18n.js?off`)
    assert.equal(m.translateText('By agent', 'ar'), 'By agent')
    assert.equal(m.translateText('Save', 'ar'), 'حفظ')
  } finally { delete globalThis.localStorage }
})
