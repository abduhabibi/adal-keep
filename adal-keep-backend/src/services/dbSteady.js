/**
 * "database is locked" (SQLITE_BUSY, in Yusra's server.log, 2026-12-02): one server holds two connections to the same
 * database — the app's and the copying's (sync/index.js) — and Adal Robots a third. A long write by one (a catch-up of
 * thousands of changes from the other PC) held the database longer than the others' 8 seconds of waiting, and their
 * write failed: an edit or an upload was lost with "database is locked".
 *   - Each connection waits up to 30 s for the database (busy_timeout).
 *   - A single statement outside a transaction that still finds it locked is tried again, 4 more times, with growing
 *     pauses (never inside a transaction: there the transaction itself fails as before and is not half repeated).
 *   - The copying applies what came in pieces of 400 changes, each its own short write (sync/engine.js apply), so the
 *     app's writes get in between.
 * Off: ADAL_DB_STEADY=0 (8 s waiting, no second try, one long write, as before).
 */
export const dbSteadyOn = () => process.env.ADAL_DB_STEADY !== '0'
export const BUSY_MS = () => (dbSteadyOn() ? 30000 : 8000)
export const APPLY_PIECE = 400

// Writes that still found it locked after every try (for the health line: services/pcHealth.js).
export const busyFails = []
const busy = (err) => err && (err.code === 'SQLITE_BUSY' || /SQLITE_BUSY|database is locked/i.test(err.message || ''))
const wait = (ms) => new Promise(r => setTimeout(r, ms))

/** A knex SQLite client class that tries a locked single statement again. */
export function steadyClient(Base) {
  return class SteadyClient extends Base {
    async _query(connection, obj) {
      for (let i = 0; ; i++) {
        try { return await super._query(connection, obj) } catch (err) {
          if (busy(err) && (i >= 4 || connection?.__knexTxId)) { busyFails.push(Date.now()); if (busyFails.length > 200) busyFails.shift() }
          if (!busy(err) || connection?.__knexTxId || i >= 4) throw err
          if (i === 0) console.warn(`[db] locked by another writer: tried again (${String(obj.sql).slice(0, 60)})`)
          await wait(250 * 2 ** i)
        }
      }
    }
  }
}
