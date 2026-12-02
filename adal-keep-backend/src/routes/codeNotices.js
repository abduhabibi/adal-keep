/** The 🔑 code notices: ✕ and the ones there are (services/codeNotices.js). Off: ADAL_CODE_NOTICE_ONE=0. */
import express from 'express'
import { oneCodeOn, removeCodeNotice, codeNoticeIds } from '../services/codeNotices.js'

const router = express.Router()
router.get('/codes/notices', async (req, res) => res.json(oneCodeOn() ? { on: true, ids: await codeNoticeIds(req.app.locals.db) } : { on: false }))
router.delete('/codes/notices/:id', async (req, res) => {
  if (!oneCodeOn()) return res.status(404).json({ error: 'off' })
  const by = req.query.from === 'notification' ? { notificationId: req.params.id } : { taskId: req.params.id }
  res.json({ removed: await removeCodeNotice(req.app.locals.db, by) })
})
export default router
