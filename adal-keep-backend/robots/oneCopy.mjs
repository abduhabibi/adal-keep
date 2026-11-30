/**
 * oneCopy.mjs — one Adal Robots on a PC, also while one is starting or stopping (2026-11-30, Main: after an install
 * three ran at once and 127.0.0.1:4010 answered nothing for over 5 minutes — the stopping one hung, a slow start was
 * taken for none, and Adal Keep started another each minute). data/robots.lock holds the process number of the one
 * that has it, taken first thing at the start (made only when there is none: two at the same moment cannot both have
 * it); a second one that finds it held by a live process stops at once. Adal Keep starts none while it is held
 * (robotsLink.keepRobotsRunning). Off: ADAL_ROBOTS_LOCK=0.
 */
import fs from 'fs'
import path from 'path'

export const lockOn = (env = process.env) => env.ADAL_ROBOTS_LOCK !== '0'
export const lockFile = (dataDir) => path.join(dataDir, 'robots.lock')

export function alive(pid) {
  if (!Number(pid)) return false
  try { process.kill(Number(pid), 0); return true } catch (e) { return e.code === 'EPERM' }
}
// (Windows gives a dead process's number to a new one: the holder touches the lock every 30 s, and a lock untouched
// for 2 minutes is nobody's.)
export const FRESH_MS = 120000
/** The process that holds the lock (alive, the lock fresh), or 0. */
export function holder(dataDir, now = Date.now()) {
  try {
    const f = lockFile(dataDir)
    if (now - fs.statSync(f).mtimeMs > FRESH_MS) return 0
    const pid = Number(fs.readFileSync(f, 'utf8').trim()); return alive(pid) ? pid : 0
  } catch { return 0 }
}
/** The holder keeps its lock fresh. */
export function keepLock(dataDir, everyMs = 30000) {
  const t = setInterval(() => { try { const d = new Date(); fs.utimesSync(lockFile(dataDir), d, d) } catch {} }, everyMs)
  t.unref?.()
  return t
}
/** → true when this process has it now; false when a live other one does. */
export function takeLock(dataDir, pid = process.pid) {
  if (!lockOn()) return true
  fs.mkdirSync(dataDir, { recursive: true })
  for (let i = 0; i < 3; i++) {
    try { const fd = fs.openSync(lockFile(dataDir), 'wx'); fs.writeSync(fd, String(pid)); fs.closeSync(fd); return true } catch (e) { if (e.code !== 'EEXIST') return true }
    const h = holder(dataDir)
    if (h && h !== pid) return false
    try { fs.unlinkSync(lockFile(dataDir)) } catch {}   // its process is gone: the lock is taken over
  }
  return true
}
export function dropLock(dataDir, pid = process.pid) {
  try { if (Number(fs.readFileSync(lockFile(dataDir), 'utf8').trim()) === pid) fs.unlinkSync(lockFile(dataDir)) } catch {}
}
