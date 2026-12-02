/**
 * The WhatsApp page instead of the Profiles page's "WhatsApp" tab (the owner, 2026-12-02; backend
 * services/waAgentPage.js). Off: ADAL_WA_PAGE=0, or ?adal_off=wapage — the tab as before, no page.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-wa-page'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/wa-page').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const waPageOn = () => on && !off('wapage')
