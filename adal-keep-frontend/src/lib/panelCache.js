/**
 * The last answer of a profile's AI-actions calls, kept in this window (the owner, 2026-12-02: "the pop up is not
 * fast, the AI action underneath doesn't come fast"): her page shows the panel at once from it, and the fresh answer
 * replaces it a moment later. In memory, and in sessionStorage (a reload). Off on a PC: adal-off "fast-panel".
 */
import { off } from './offSwitch.js'

export const fastPanelOn = () => !off('fast-panel')
const mem = new Map()
const KEY = (kind, id) => `adal-panel-${kind}-${id}`

export function cached(kind, id) {
  if (!fastPanelOn() || id == null) return null
  const k = KEY(kind, id)
  if (mem.has(k)) return mem.get(k)
  try { const v = JSON.parse(sessionStorage.getItem(k) || 'null'); if (v) mem.set(k, v); return v } catch { return null }
}
export function keep(kind, id, v) {
  if (!fastPanelOn() || id == null || v == null) return
  const k = KEY(kind, id)
  mem.set(k, v)
  try { sessionStorage.setItem(k, JSON.stringify(v)) } catch {}
}
