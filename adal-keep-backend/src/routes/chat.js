/**
 * /api/chat — the chat page and the lock screen's "send the receipt to Adal".
 * Everything goes through chatCloud.js (the chat server).
 */
import express from 'express'
import multer from 'multer'
import * as chat from '../services/chatCloud.js'
import { unlockApproved, statusPayload } from '../services/subscription.js'
import { mainURL, mainKey } from '../services/mainPC.js'

const router = express.Router()

/**
 * A PC that follows the main PC (Settings → Main PC) is part of the main
 * PC's agency: its chat is the main PC's chat. Every chat call goes there —
 * one agency, one account, every message through the main PC.
 */
router.use('/chat', async (req, res, next) => {
  const main = mainURL()
  // The licence (receipt → unlock) stays this PC's own.
  if (!main || /^\/(unlock-request|unlock-status)\b/.test(req.path)) return next()
  try {
    const headers = {}
    for (const h of ['content-type', 'x-adal-who', 'accept']) if (req.headers[h]) headers[h] = req.headers[h]
    headers['x-adal-pc'] = await mainKey()   // the main PC lets in only computers it said "Yes" to
    let body
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (/json/i.test(req.headers['content-type'] || '')) body = JSON.stringify(req.body ?? {})
      else { const c = []; for await (const x of req) c.push(x); body = Buffer.concat(c) }
    }
    const r = await fetch(`${main}/api${req.originalUrl.replace(/^\/api/, '')}`, { method: req.method, headers, body, signal: AbortSignal.timeout(60000) })
    // Not approved yet: say so here (this PC's own page is not the one to ask).
    if (r.status === 401) return res.status(503).json({ error: 'The other office PC has not let this PC in yet — at the other office PC, say "Yes" to this computer (it asks once).' })
    res.status(r.status)
    for (const h of ['content-type', 'content-disposition', 'cache-control']) { const v = r.headers.get(h); if (v) res.setHeader(h, v) }
    res.end(Buffer.from(await r.arrayBuffer()))
  } catch (e) {
    res.status(502).json({ error: `The chat is on the other office PC (${main}), and it did not answer: ${e.message}` })
  }
})
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  // Pictures, documents, voice notes — never programs or scripts.
  fileFilter: (req, file, cb) => cb(null, !/\.(exe|bat|cmd|com|msi|ps1|vbs|js|jar|scr|sh|apk|dll)$/i.test(file.originalname || '')),
})

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req, req.app.locals.db)) }
  catch (e) { res.status(e.status && e.status < 600 ? e.status : 500).json({ error: e.message }) }
}

router.get('/chat/status', wrap(async (req, db) => {
  if (!chat.chatConfigured()) return { configured: false }
  return { configured: true, me: await chat.me(db) }
}))
router.get('/chat/agencies', wrap((req, db) => chat.agencies(db)))
router.get('/chat/conversations', wrap((req, db) => chat.conversations(db)))
router.get('/chat/messages', wrap((req, db) => chat.messages(db, req.query.conversation, req.query.after, req.query.since, { read: req.query.read !== '0' })))
// Read on any window (this PC, a Companion, the online copy, a phone): read everywhere.
router.post('/chat/conversations/:id/read', express.json(), wrap((req, db) => chat.markRead(db, req.params.id, req.body?.up_to)))
router.post('/chat/direct/:agencyId', wrap(async (req, db) => ({ id: await chat.openDirect(db, req.params.agencyId) })))
router.post('/chat/send', upload.single('file'), wrap((req, db) => chat.send(db, req.body.conversation, req.body.body,
  req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype, name: req.file.originalname } : null,
  { kind: req.body.kind || null, replyTo: req.body.reply_to || null, forward: req.body.forward || null })))
router.post('/chat/messages/:id/edit', express.json(), wrap((req, db) => chat.editMessage(db, req.params.id, req.body?.body)))
router.post('/chat/messages/:id/delete', wrap((req, db) => chat.deleteMessage(db, req.params.id)))
router.post('/chat/conversations/:id/pin', express.json(), wrap((req, db) => chat.pinMessage(db, req.params.id, req.body?.message || null)))
router.post('/chat/groups', express.json(), wrap(async (req, db) => ({ id: await chat.createGroup(db, req.body?.title, req.body?.members) })))
router.get('/chat/groups/:id/members', wrap((req, db) => chat.groupMembers(db, req.params.id)))
router.post('/chat/groups/:id/members', express.json(), wrap((req, db) => chat.addMembers(db, req.params.id, req.body?.members)))
router.post('/chat/groups/:id/remove', express.json(), wrap((req, db) => chat.removeMember(db, req.params.id, req.body?.agency)))
router.post('/chat/groups/:id/admin', express.json(), wrap((req, db) => chat.setAdmin(db, req.params.id, req.body?.agency, req.body?.admin)))
router.post('/chat/groups/:id/rename', express.json(), wrap((req, db) => chat.renameGroup(db, req.params.id, req.body?.title)))
router.post('/chat/typing', express.json(), wrap(async (req, db) => { await chat.setTyping(db, req.body?.conversation); return { ok: true } }))
router.get('/chat/typing', wrap((req, db) => chat.typingIn(db, req.query.conversation)))
router.post('/chat/ping', wrap(async (req, db) => { await chat.ping(db); return { ok: true } }))
router.get('/chat/search', wrap((req, db) => chat.search(db, req.query.q)))

// Any chat picture, document or voice note (also under /chat/file).
for (const route of ['/chat/image', '/chat/file']) router.get(route, async (req, res) => {
  try {
    const img = await chat.image(req.app.locals.db, req.query.path)
    res.set('Content-Type', img.type).set('Cache-Control', 'private, max-age=86400')
    if (req.query.name) res.set('Content-Disposition', `inline; filename="${String(req.query.name).replace(/[^\w. -]/g, '_')}"`)
    res.send(img.body)
  } catch (e) { res.status(e.status || 500).end() }
})

// Lock screen: the receipt goes to Adal; once Adal approves, this PC unlocks.
router.post('/chat/unlock-request', upload.single('image'), wrap(async (req, db) => {
  if (!req.file) throw new chat.ChatError('Choose the picture of the payment receipt.', 400)
  return chat.sendUnlockRequest(db, { buffer: req.file.buffer, mimetype: req.file.mimetype })
}))
router.get('/chat/unlock-status', wrap(async (req, db) => {
  if (!chat.chatConfigured()) return { configured: false }
  const r = await chat.unlockStatus(db)
  // Confirmed in Admin → Billing: the signed licence did the extending (billing.js); it must not add 6 more months here.
  if (r?.status === 'approved' && /^confirmed/.test(r.note || '')) return { ...r, unlocked: statusPayload().mode === 'active' }
  if (r?.status === 'approved') { const u = unlockApproved(); return { ...r, unlocked: !!u.ok } }
  return r || { status: 'none' }
}))

// A PC Adal marked paid unlocks itself, also during the trial (not only
// from the lock screen): checked a minute after start, then every 30 minutes.
export function watchPaid(db) {
  const check = async () => {
    try {
      if (!chat.chatConfigured() || statusPayload().mode === 'active') return
      if (await chat.paidByAdal(db)) { unlockApproved(); console.log('[chat] Adal marked this PC paid — unlocked') }
    } catch {}
  }
  setTimeout(check, 60 * 1000).unref?.()
  setInterval(check, 30 * 60 * 1000).unref?.()
}

export default router
