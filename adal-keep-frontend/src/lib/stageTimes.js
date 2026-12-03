/**
 * Each girl's step and since when, for the Profiles list (the owner 2026-12-03, item 10; backend
 * services/girlTracker.js). The list tells the PC the steps it sees (only girls whose journey is known), the PC keeps
 * when each new one started. sinceOf() feeds the "Waiting longest" sort. Also every girl's dates that run out (12).
 */
import { useEffect, useRef, useState } from 'react'
import api from '../services/api'
import { girlOn, girlParts } from './girlParts'

let now = {}, days = {}, dates = {}
export const sinceOf = (id) => now[id]?.since || null
export function useStageTimes(seen) {
  const [, redraw] = useState(0)
  const sent = useRef('')
  useEffect(() => {
    let live = true
    girlParts().then(() => {
      if (girlOn('expiries')) api.get('/girls/expiries', { timeout: 15000 }).then(r => { dates = r.data || {}; live && redraw(n => n + 1) }).catch(() => {})
    })
    return () => { live = false }
  }, [])
  const key = JSON.stringify(seen)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => girlParts().then(async () => {
      if (!girlOn('stagetimes')) return
      if (Object.keys(seen).length && key !== sent.current) { sent.current = key; await api.post('/girls/stages', { phases: seen }, { timeout: 15000 }).catch(() => {}) }
      const r = await api.get('/girls/stages', { timeout: 15000 }).catch(() => null)
      if (r?.data) { now = r.data.now || {}; days = r.data.days || {}; if (live) redraw(n => n + 1) }
    }), 1500)
    return () => { live = false; clearTimeout(t) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { now, days, dates }
}
