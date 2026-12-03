// Short help on each page (#38) and "What's new" after an update (#39), the owner 2026-12-03: every page's help
// has 3 to 5 lines in English, Amharic and Arabic, each in its own script; addresses with an id find their page;
// the release's note is read with an id that changes with it, all three languages, a broken file shows nothing,
// off → nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const { PAGE_HELP, helpFor } = await import('../../adal-keep-frontend/src/lib/pageHelp.js')
const { whatsNew, FILE } = await import('../src/services/whatsNew.js')
const ETHIOPIC = /[ሀ-፿]/, ARABIC = /[؀-ۿ]/

test('help: every page 3 to 5 lines in each language, the right script', () => {
  for (const [page, h] of Object.entries(PAGE_HELP)) {
    for (const l of ['en', 'am', 'ar']) assert.ok(h[l].length >= 3 && h[l].length <= 5, `${page} ${l}: ${h[l].length} lines`)
    assert.equal(h.am.length, h.en.length, page); assert.equal(h.ar.length, h.en.length, page)
    h.am.forEach(x => assert.match(x, ETHIOPIC, `${page} am`)); h.ar.forEach(x => assert.match(x, ARABIC, `${page} ar`))
  }
})
test('help: an address finds its page; others get the general lines', () => {
  assert.equal(helpFor('/profiles/123', 'am').lines, PAGE_HELP['/profiles/:id'].am)
  assert.equal(helpFor('/profiles/123/edit').lines, PAGE_HELP['/profiles/:id'].en)
  assert.equal(helpFor('/brokers/4', 'ar').lines, PAGE_HELP['/brokers'].ar)
  assert.equal(helpFor('/reports/').lines, PAGE_HELP['/reports'].en)
  assert.equal(helpFor('/nowhere').general, true)
  assert.equal(helpFor('/profiles', 'xx').lines, PAGE_HELP['/profiles'].en)
})

test("what's new: the release's note, all three languages, an id that changes with it", () => {
  const n = whatsNew()
  assert.equal(n.on, true); assert.match(n.id, /^[0-9a-f]{16}$/); assert.ok(n.items.length >= 1)
  for (const i of n.items) { assert.ok(i.en); assert.match(i.am, ETHIOPIC); assert.match(i.ar, ARABIC) }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-')), f = path.join(dir, 'w.json')
  fs.writeFileSync(f, JSON.stringify({ date: '2027-01-01', items: [{ en: 'One' }] }))
  const a = whatsNew(f)
  assert.deepEqual(a.items, [{ en: 'One', am: 'One', ar: 'One' }], 'a missing language falls back to English')
  fs.writeFileSync(f, JSON.stringify({ items: [{ en: 'Two' }] }))
  assert.notEqual(whatsNew(f).id, a.id)
  fs.writeFileSync(f, '{broken'); assert.deepEqual(whatsNew(f), { on: true, items: [] })
  assert.deepEqual(whatsNew(path.join(dir, 'none.json')), { on: true, items: [] })
  assert.deepEqual(whatsNew(FILE, { ADAL_WHATS_NEW: '0' }), { on: false })
})
test("what's new: the file is in the release (src/ is shipped)", () => {
  assert.ok(FILE.replace(/\\/g, '/').endsWith('adal-keep-backend/src/whats-new.json'))
  const src = fs.readFileSync(new URL('../scripts/build-lan-release.mjs', import.meta.url), 'utf8')
  assert.match(src, /\['src', 'scripts'/)
})
