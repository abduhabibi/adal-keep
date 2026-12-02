// No asking, no reload loop (2026-12-02): a reload or a move to this PC's own copy happens by itself, only when nobody
// is typing, at most once in 30 minutes (adal-keep-frontend/src/lib/quietMove.js); the "other office PC is not
// answering · Work on this PC's copy" note and the "Open the new version" button are not shown with it on.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const FE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-keep-frontend', 'src')
const store = new Map()
const listeners = {}
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) }
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
globalThis.window = { addEventListener: (e, f) => { listeners[e] = f } }
globalThis.document = { activeElement: null }
globalThis.location = { search: '' }

mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000 })
const q = await import(`${FE}/lib/quietMove.js`)
const SEC = 1000, MIN = 60 * SEC
const tick = (ms) => mock.timers.tick(ms)

test('only when nobody is typing', () => {
  q._reset()
  listeners.keydown()                       // a key now
  assert.equal(q.freeNow(), false)
  tick(25 * SEC)
  assert.equal(q.freeNow(), true)
  document.activeElement = { tagName: 'INPUT' }   // a text box in use
  assert.equal(q.freeNow(), false)
  document.activeElement = null
})

test('at most once in 30 minutes, whatever asks; never a loop', () => {
  q._reset()
  let reloads = 0
  q.whenFree('new-version', () => reloads++)
  q.whenFree('new-version', () => reloads++)   // (the same thing asked twice: one wait)
  tick(10 * SEC)
  assert.equal(reloads, 1)
  // The version changes again (or the window moved): it waits, it does not reload again now.
  q.whenFree('new-version', () => reloads++)
  q.whenFree('to-own', () => reloads++)
  tick(10 * MIN)
  assert.equal(reloads, 1)
  tick(21 * MIN)
  assert.equal(reloads, 2, 'after 30 minutes: one more')
  tick(10 * MIN)
  assert.equal(reloads, 2, 'not both at once')
  // Typing all the time: it waits as long as that lasts.
  q._reset(); listeners.keydown()
  let moved = 0
  q.whenFree('to-own', () => moved++)
  for (let i = 0; i < 20; i++) { tick(10 * SEC); listeners.keydown() }
  assert.equal(moved, 0)
  tick(30 * SEC)
  assert.equal(moved, 1)
})

test('the window never asks "work on this PC or that PC", and the new version is never a button, with it on', () => {
  const online = fs.readFileSync(`${FE}/lib/companionOnline.js`, 'utf8')
  assert.match(online, /function watchMainPC\(\) \{\n  if \(ownAlwaysOn\(\)\) return watchOwnCopy\(\)/)
  const own = online.slice(online.indexOf('function watchOwnCopy'), online.indexOf('function watchMainPC'))
  assert.ok(own.includes('whenFree') && !own.includes('windowNote'), 'no note: by itself')
  const direct = fs.readFileSync(`${FE}/lib/companionDirect.js`, 'utf8')
  assert.match(direct, /else if \(quietMoveOn\(\)\) whenFree\('to-pc', go\)\s.*\n\s*else windowNote\('main-pc', 'The other office PC is on\.'/)
  const banner = fs.readFileSync(`${FE}/components/UpdateBanner.jsx`, 'utf8')
  assert.match(banner, /if \(updated && !quietMoveOn\(\)\) \{/)
  assert.match(banner, /whenFree\('new-version', \(\) => location\.reload\(\)\)/)
})

test('off switch: adal-off quietmove', () => {
  store.set('adal-off', 'quietmove')
  assert.equal(q.quietMoveOn(), false)
  store.delete('adal-off')
  assert.equal(q.quietMoveOn(), true)
})
