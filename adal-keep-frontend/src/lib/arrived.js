/**
 * Arrived (the owner 2026-12-03: "if the girl has arrived in KSA, I don't have to care about her, so put her in another
 * tab called Arrived"; backend services/girlTracker.js): the girls whose arrival date is set. They leave every other
 * tab and list and show only under Arrived. Off: ADAL_ARRIVED=0, or ?adal_off=arrived.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { girlOn, girlParts } from './girlParts'
import { gw } from './girlWords'

let ids = new Set()
const KEY = 'adal-arrived-ids'
try { ids = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')) } catch {}
const tell = () => { try { localStorage.setItem(KEY, JSON.stringify([...ids])) } catch {} ; window.dispatchEvent(new Event('adal-arrived')) }
export const arrivedOn = () => girlOn('arrived')
export const isArrivedHere = (id) => arrivedOn() && ids.has(Number(id))
export async function loadArrived() {
  await girlParts()
  if (!arrivedOn()) return ids
  try { ids = new Set((await api.get('/girls/arrived', { timeout: 15000 })).data.map(Number)); tell() } catch {}
  return ids
}
/** Arrived (true) or back (false); a toast with Undo. */
export async function markArrived(id, yes = true) {
  const r = await api.post(`/girls/${id}/arrived`, { arrived: yes })
  if (r.data?.arrived) ids.add(Number(id)); else ids.delete(Number(id))
  tell()
  window.dispatchEvent(new Event('adal-profile-changed'))
  toast.success(yes ? `✈️ ${gw('arrived')}` : gw('notArrived'), { id: `arrived-${id}` })
  return r.data
}
export function useArrived() {
  const [, set] = useState(0)
  useEffect(() => {
    const f = () => set(n => n + 1)
    window.addEventListener('adal-arrived', f)
    loadArrived().then(f)
    const t = setInterval(() => loadArrived(), 30000)
    return () => { window.removeEventListener('adal-arrived', f); clearInterval(t) }
  }, [])
  return { on: arrivedOn(), has: (id) => isArrivedHere(id) }
}
