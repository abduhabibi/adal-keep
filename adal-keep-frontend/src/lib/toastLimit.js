/**
 * No "…starting" box left on the screen for ever (review 2026-12-02): a toast.loading given no duration of its own
 * goes away after 3 minutes, when the call it waited for never answered. One updated again (the same id) starts its
 * 3 minutes again; one with its own duration (the X's waitToast: Infinity, the crop: 2 min) is unchanged.
 * Off: ADAL_PROFILE_CHECKS=0, or ?adal_off=toastlimit.
 */
import toast from 'react-hot-toast'
import { checkOn } from './profileChecksOn'

export const LOADING_MAX_MS = 180000
if (!toast.loading.__limited) {
  const original = toast.loading
  const limited = (msg, opts = {}) => original(msg, checkOn('toastlimit') && opts?.duration == null ? { ...opts, duration: LOADING_MAX_MS } : opts)
  limited.__limited = true
  toast.loading = limited
}
