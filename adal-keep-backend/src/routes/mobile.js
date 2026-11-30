/**
 * /api/mobile — the phone app (adal-phone).
 *   POST /mobile/pair {number}  the phone found this PC on the Wi-Fi and asks
 *                               "are you PC <number>?" → this PC's addresses
 *                               (Wi-Fi and Tailscale) when the number is right
 *   GET  /mobile/ping           "is the PC there?" (the app's start-up check)
 *   GET  /mobile/app(.apk)      the newest phone app (the app updates itself from it)
 *   GET  /mobile/cloud          the online copy for phones: state + paired phones
 *   POST /mobile/push-token     a phone's Firebase push token (instant "needs you")
 * Only the main PC pairs; wrong numbers are counted per phone and slowed down.
 */
import express from 'express'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { pcNumber, notMainPC as isFollower, tailscaleInfo } from '../services/mainPC.js'   // (phones pair with the main PC's role)
import { getLanAddresses } from '../services/discovery.js'
import { liveStatus } from '../services/liveChannel.js'
import { joinRequests, joinPresence, answerJoin, setPhonePassword, phonePasswordSet, relayStatus, cloudOn, cloudStatus, makeDevice, listDevices, setDeviceRevoked, syncNow } from '../services/cloudSync.js'
import { onThisPC, fromCompanion } from './trash.js'

const router = express.Router()
const misses = new Map()   // ip → [times of wrong numbers]

// The newest phone app this PC hands out (src/phone-app, updated with the PC).
const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'phone-app')
router.get('/mobile/app', (req, res) => {
  try { res.json(JSON.parse(fs.readFileSync(path.join(APP_DIR, 'version.json'), 'utf8'))) }
  catch { res.status(404).json({ error: 'No phone app on this PC' }) }
})
router.get('/mobile/app.apk', (req, res) => {
  const f = path.join(APP_DIR, 'AdalKeep.apk')
  if (!fs.existsSync(f)) return res.status(404).json({ error: 'No phone app on this PC' })
  res.download(f, 'Adal Keep.apk', { headers: { 'Content-Type': 'application/vnd.android.package-archive' } })
})

router.get('/mobile/ping', (req, res) => res.json({ ok: true, app: 'adal-keep', main: !isFollower() }))

router.post('/mobile/pair', async (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || '?'
  const now = Date.now()
  const recent = (misses.get(ip) || []).filter(t => now - t < 10 * 60 * 1000)
  if (recent.length >= 10) return res.status(429).json({ error: 'Too many wrong numbers. Wait 10 minutes.' })
  if (isFollower()) return res.status(409).json({ error: 'This PC follows another office PC. Pair with the PC that keeps the office data.' })
  const number = String(req.body?.number || '').replace(/\D/g, '')
  if (number !== pcNumber()) {
    misses.set(ip, [...recent, now])
    return res.status(403).json({ error: 'That is not this PC\'s number.' })
  }
  misses.delete(ip)
  const port = Number(process.env.PORT) || 4000
  const ts = await tailscaleInfo().catch(() => ({}))
  let company = null
  try { company = (await req.app.locals.db('companies').first('name'))?.name || null } catch {}
  // The phone's own online account: it works from the online copy when this PC is off.
  let cloud = null
  // (A phone that already has one sends no device name: no second account.)
  if (req.body?.device && await cloudOn(req.app.locals.db).catch(() => false)) {
    try { cloud = await makeDevice(req.app.locals.db, String(req.body.device).slice(0, 60)) }
    catch (e) { console.warn('[mobile] online account for the phone:', e.message) }
  }
  res.json({
    ok: true,
    cloud,
    name: company || 'Adal Keep',
    lan: getLanAddresses().filter(a => !a.startsWith('100.')).map(a => `http://${a}:${port}`),
    tailscale: ts?.ip ? `http://${ts.ip}:${port}` : null,
  })
})

// Settings → phones: the online copy's state, the paired phones, remove a phone.
router.get('/mobile/cloud', async (req, res) => {
  const db = req.app.locals.db
  let devices = []
  let error = cloudStatus.error
  try { if (await cloudOn(db)) devices = await listDevices(db) } catch (e) { error = error || e.message }
  const pairing = await phonePasswordSet(db).catch(() => null)
  res.json({ ...cloudStatus, on: await cloudOn(db).catch(() => false), devices, error, relay: relayStatus, live: liveStatus, pcNumber: pcNumber(), pairing })
})
// The agency's phone password (pairing from anywhere). Set on the main PC itself.
router.post('/mobile/phone-password', async (req, res) => {
  if (!onThisPC(req) && !fromCompanion(req)) return res.status(403).json({ error: 'Set the phone password on the PC that keeps the office data.' })
  if (isFollower()) return res.status(403).json({ error: 'This PC follows the other office PC — set it there.' })
  try { await setPhonePassword(req.app.locals.db, pcNumber(), req.body?.password); res.json({ ok: true }) }
  catch (e) { res.status(400).json({ error: /keep_set_phone_password|schema cache|PGRST/i.test(e.message) ? 'Run adal-admin/supabase/keep-sync.sql in Supabase once more first.' : e.message }) }
})
// Phones asking to join: the PC answers "Yes, it's me" / No (never a phone itself).
router.get('/mobile/join-requests', async (req, res) => {
  // Asked by this PC's own open page: someone is here to say Yes.
  if (onThisPC(req)) {
    joinPresence.at = Date.now()
    joinPresence.who = await req.app.locals.db('settings').where({ key: 'active_employee_name' }).first('value').then(r => r?.value || '').catch(() => '')
  }
  res.json(isFollower() ? [] : joinRequests.list)
})
router.post('/mobile/join-requests/:id', async (req, res) => {
  if (req.headers['x-adal-cloud']) return res.status(403).json({ error: 'Answer on a PC of the agency.' })
  try { await answerJoin(req.app.locals.db, req.params.id, req.body?.ok === true); res.json({ ok: true }) }
  catch (e) { res.status(400).json({ error: e.message }) }
})
// A phone's Firebase push token: the main PC wakes it at once for a "needs you" (services/fcmPush.js).
router.post('/mobile/push-token', async (req, res) => {
  if (isFollower()) return res.status(409).json({ error: 'The PC that keeps the office data keeps the phones\' push tokens.' })
  try {
    const { savePushToken, pushReady } = await import('../services/fcmPush.js')
    await savePushToken(req.app.locals.db, req.body?.token, req.body?.device)
    res.json({ ok: true, push: pushReady() })
  } catch (e) { res.status(e.status || 500).json({ error: e.message }) }
})
router.post('/mobile/cloud/sync', async (req, res) => {
  syncNow(req.app.locals.db).catch(() => {})
  res.json({ ok: true })
})
router.post('/mobile/devices/:id/revoke', async (req, res) => {
  if (!onThisPC(req)) return res.status(403).json({ error: 'Remove phones on the PC that keeps the office data.' })
  try { await setDeviceRevoked(req.app.locals.db, req.params.id, req.body?.revoked !== false); res.json({ ok: true }) }
  catch (e) { res.status(500).json({ error: e.message }) }
})

export default router
