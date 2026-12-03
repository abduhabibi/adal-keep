/**
 * May the person here see money (backend services/money.js)? Asked once per window; a "no" or the PC off shows
 * nothing. Off: ADAL_MONEY=0 on the PC, or ?adal_off=money on this window.
 */
import api from '../services/api'
import { off } from './offSwitch'

let asking = null
export function moneyMay() {
  if (off('money')) return Promise.resolve(false)
  if (!asking) asking = api.get('/money/me', { adalNoCache: true }).then(r => !!r.data?.may).catch(() => { asking = null; return false })
  return asking
}
export const CURRENCIES = ['ETB', 'USD', 'SAR']
export const fmtMoney = (n, c) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${c}`
