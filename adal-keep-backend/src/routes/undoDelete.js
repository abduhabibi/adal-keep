/**
 * Undo of a delete, from the toast that said it (the owner, 2026-12-01: deleting a document or a girl is instant,
 * with Undo for 3 s, on every PC and the phone). Not the whole Trash (that opens only on the PC that holds the
 * data): one entry, only by the device that deleted it (its address and name, as the Trash wrote them), and only
 * within 2 minutes. Off: ADAL_FAST_DELETE=0 (the route says off; the pages then wait and ask "Delete?" as before).
 */
import express from 'express'
import { restore, whoFrom } from '../services/trash.js'

const router = express.Router()
export const fastDeleteOn = () => process.env.ADAL_FAST_DELETE !== '0'
const WITHIN_MS = 2 * 60 * 1000

router.get('/app/fast-delete', (req, res) => res.set('Cache-Control', 'no-store').json({ on: fastDeleteOn() }))
router.post('/undo-delete/:trashId', async (req, res) => {
  if (!fastDeleteOn()) return res.status(404).json({ error: 'off' })
  try {
    const db = req.app.locals.db
    const t = await db('trash').where('id', Number(req.params.trashId)).first()
    if (!t) return res.status(404).json({ error: 'It is not in the Trash any more.' })
    if (Date.now() - Date.parse(t.deleted_at) > WITHIN_MS) return res.status(409).json({ error: 'Too late to undo here: it is in the Trash.' })
    if (t.deleted_from && t.deleted_from !== whoFrom(req).deleted_from) return res.status(403).json({ error: 'Only the device that deleted it can undo it here: it is in the Trash.' })
    res.json(await restore(db, t.id))
  } catch (e) { res.status(400).json({ error: e.message }) }
})
export default router
