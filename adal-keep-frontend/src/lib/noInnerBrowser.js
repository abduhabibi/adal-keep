/**
 * No browser inside Adal Keep (the owner, 2026-12-01: "keep it simple and clean and make it out of
 * Adal Keep"): no live view, Page/Picture, address bar or Expand anywhere; a run shows one status line,
 * and when it needs a person, "Open the robot window" brings the robot's own window on the screen of
 * the PC doing the run — on that click only. Off: ADAL_NO_INNER_BROWSER=0, or ?adal_off=noinnerbrowser.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-no-inner-browser'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/no-inner-browser').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const noInnerBrowser = () => on && !off('noinnerbrowser')

/** This window is on the PC that serves Adal Keep (the robots' window would come up right here). */
export const onServerPc = () => ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)

/** One line for a run: what it is doing, or what it needs. */
export function statusLine(run) {
  if (!run) return 'Working…'
  const why = String(run.pause_reason || '')
  if (run.status === 'paused') return /captcha|robot|recaptcha/i.test(why) ? 'Needs you: tick “I’m not a robot”' : `Paused: ${why || 'needs you'}`
  if (run.status === 'done' || run.status === 'success') return 'Done'
  if (run.status === 'pending') return 'Waiting in line…'
  if (run.status === 'failed' || run.status === 'error') return `Stopped: ${run.error || why || 'see Robot history'}`
  if (run.status === 'cancelled') return 'Cancelled'
  return 'Working…'
}
