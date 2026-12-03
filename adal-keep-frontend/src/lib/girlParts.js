/**
 * The girl tracker's parts (backend services/girlTracker.js): on when the PC says so and not switched off in this
 * window (?adal_off=stagetimes / afterwafid / expiries / countrydocs / dupnamedob / family).
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-girl-parts'
let parts = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } })()
const asked = api.get('/girls/parts').then(r => {
  parts = r.data || {}
  try { localStorage.setItem(KEY, JSON.stringify(parts)) } catch {}
  return parts
}).catch(() => parts)
export const girlOn = (part) => parts?.[part] !== false && !!parts && !off(part)
export const girlParts = () => asked

/** Re-draws once the PC has said which parts are on. */
import { useEffect, useState } from 'react'
export function useGirlParts() {
  const [, set] = useState(0)
  useEffect(() => { let on = true; asked.then(() => { if (on) set(n => n + 1) }); return () => { on = false } }, [])
  return girlOn
}
