/**
 * ingestGuard.js — POST /api/companion/ingest is open to any computer on the office network (the Companion scanner
 * sends no PC key), and it could put a file straight into any girl's profile field — her Passport too — with only her
 * profile number (2026-12-02, the final review). Now, from a computer this PC has not said Yes to:
 *   - a suspended computer is refused (it was let through: this address was checked before the suspension);
 *   - the file still arrives, but in the shared file tray only (a person drags it onto her profile): the profile
 *     number it names is not used. This PC itself and approved computers attach as before.
 * Off: ADAL_INGEST_GUARD=0 (as before).
 */
import { isLocal, approvedPC, isSuspended } from './networkGate.js'

export const ingestGuardOn = (env = process.env) => env.ADAL_INGEST_GUARD !== '0'

export function ingestGuard(req, res, next) {
  if (!ingestGuardOn()) return next()
  try {
    if (isLocal(req) || approvedPC(req)) return next()
    if (isSuspended(req)) return res.status(403).json({ error: 'This computer was suspended by the main PC', suspended: true })
    // Tray only: the profile number in the address, and the one in the form (read later by the upload step), are dropped.
    if (req.query) delete req.query.profile_id
    let body
    Object.defineProperty(req, 'body', {
      configurable: true, enumerable: true,
      // (the upload step makes the body first and fills its fields after: the number is dropped each time it is read)
      get: () => { if (body && typeof body === 'object') { try { delete body.profile_id } catch {} } return body },
      set: (v) => { body = v },
    })
    req.adalTrayOnly = true
  } catch {}
  next()
}
