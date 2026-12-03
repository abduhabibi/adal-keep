/**
 * The phone's outbox (2026-12-03): what a person did with no internet (a new profile with her passport scan and photos, a document, an edit) is kept
 * ON THE PHONE, byte for byte (the files go into IndexedDB as they are: no resize, no recompress), and sent in the order it was made as soon as the line is
 * back (the browser's "online", the app opening again, and every minute while something waits). A send that fails for a reason other than the line
 * (the PC refused it) is not repeated for ever: 5 tries, then it stays listed as failed with the reason. Nothing is ever dropped silently.
 * Off: localStorage 'adal-off' holding "outbox" (the old behaviour: a call with no internet fails at once).
 */
import { off } from '../lib/offSwitch.js'

export const outboxOn = () => !off('outbox')
export const isNetError = (e) => !!e && (e.status === 503 || /No internet|too slow|Failed to fetch|NetworkError|Load failed|network/i.test(String(e.message || e)))
const MAX_TRIES = 5

/** A store with put / del / all (the real one is IndexedDB, tests give a Map). */
export function memoryStore() { const m = new Map(); return { put: async (k, v) => { m.set(k, v) }, del: async (k) => { m.delete(k) }, all: async () => [...m.values()] } }

export function idbStore(name = 'adal-outbox') {
  const open = () => new Promise((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('ops', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  const run = async (mode, fn) => { const db = await open(); return new Promise((ok, no) => { const tx = db.transaction('ops', mode); const q = fn(tx.objectStore('ops')); tx.oncomplete = () => { db.close(); ok(q?.result) }; tx.onerror = () => { db.close(); no(tx.error) } }) }
  return { put: (k, v) => run('readwrite', s => s.put(v)), del: (k) => run('readwrite', s => s.delete(k)), all: () => run('readonly', s => s.getAll()) }
}

export function createOutbox({ store, send, onChange = () => {}, now = Date.now }) {
  let draining = null, seq = 0
  const list = async () => (await store.all()).sort((a, b) => a.id - b.id)
  const changed = async () => { try { onChange(await list()) } catch {} }
  return {
    list,
    async enqueue(op) {
      const id = now() * 1000 + (seq++ % 1000)
      await store.put(id, { id, at: new Date(now()).toISOString(), tries: 0, op })
      await changed(); return id
    },
    /** Sends what waits, oldest first; stops at the first line problem (the rest keeps its place). */
    drain() {
      if (draining) return draining
      draining = (async () => {
        const out = { sent: 0, failed: 0, waiting: 0 }
        for (const item of await list()) {
          if (item.failed) continue
          try { await send(item.op); await store.del(item.id); out.sent++ }
          catch (e) {
            if (isNetError(e)) break
            item.tries = (item.tries || 0) + 1; item.error = String(e?.message || e).slice(0, 200)
            if (item.tries >= MAX_TRIES) { item.failed = true; out.failed++ }
            await store.put(item.id, item)
          }
        }
        out.waiting = (await list()).filter(i => !i.failed).length
        await changed(); return out
      })().finally(() => { draining = null })
      return draining
    },
  }
}
