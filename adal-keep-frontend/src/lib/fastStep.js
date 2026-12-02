/**
 * The step pop-up at once (the owner, 2026-12-02: "I can't see the AI action, I'm in the Musaned page, and it doesn't
 * give me the pop-up fast, and sometimes it really forgets"):
 *   - the Musaned step opens from what this page already knows (her journey), the server's answer only corrects it;
 *   - its button says what it does ("Starting Musaned…"), never a lasting "…": the pop-up closes after a moment and
 *     the run's own toast and her page carry on;
 *   - her AI actions show on the Musaned stages too (CV, Musaned, waiting, selected, Wafid), the robots of that stage.
 * Off: ADAL_FAST_STEP=0, or ?adal_off=faststep — as before.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-fast-step'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/fast-step').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const fastStepOn = () => on && !off('faststep')

/** Each stage before Wafid FIT: its robots, in order ([workflow id, its name in the list]). */
export const STAGE_ACTIONS = {
  cv: [['musaned_add_candidate', 'Musaned · Make Musaned']],
  musaned: [['musaned_add_candidate', 'Musaned · Make Musaned'], ['musaned_check_chosen', 'Musaned · Check if chosen']],
  waiting: [['musaned_check_chosen', 'Musaned · Check if chosen'], ['musaned_add_candidate', 'Musaned · Make Musaned']],
  selected: [['musaned_check_chosen', 'Musaned · Check if chosen'], ['wafid_book', 'Wafid · Book medical']],
  wafid: [['wafid_book', 'Wafid · Book medical'], ['wafid_slip', 'Wafid · Appointment slip'], ['wafid_check', 'Wafid · Check result']],
}
/** How long the step button may say "Starting…" before the pop-up gives way (the run goes on). */
export const STEP_HOLD_MS = 2500
