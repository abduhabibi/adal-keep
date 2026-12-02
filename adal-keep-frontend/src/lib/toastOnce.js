/**
 * The same error message is shown once at a time (asked on 2026-11-23: five
 * "Signed out: you can look, not change" boxes stacked on a profile page —
 * each part of the page asked the PC and got the same answer).
 *
 * toast.error(text) without an id gets the text as its id, so a second one
 * with the same text replaces the first instead of stacking. A call with its
 * own id (a loading toast turned into an error) is unchanged.
 */
import toast from 'react-hot-toast'
import { off } from './offSwitch.js'

if (!toast.error.__once) {
  const original = toast.error
  const once = (msg, opts = {}) => original(msg, typeof msg === 'string' && !opts?.id ? { ...opts, id: `err:${msg}` } : opts)
  once.__once = true
  toast.error = once
}

/**
 * The same for success and plain notices (the review of 2026-12-02: "Saved" pressed twice stacked two boxes):
 * one at a time per text, the second replaces the first. Off: ?adal_off=toastonce-ok (errors still once).
 */
export const onceBy = (original, kind) => {
  const once = (msg, opts = {}) => original(msg, typeof msg === 'string' && !opts?.id ? { ...opts, id: `${kind}:${msg}` } : opts)
  once.__once = true
  return once
}
// not loading: each loading box is turned into its own result by its id
if (!toast.success.__once && !off('toastonce-ok')) toast.success = onceBy(toast.success, 'success')
