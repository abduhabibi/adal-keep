/**
 * Buttons that show only a sign (✕, ×) get a name (the review of 2026-12-02: seven close buttons — the WhatsApp
 * send box, the selection bar, Add from Musaned, chat — said nothing to a screen reader and had no hover tip).
 * One place for every page: a button whose whole text is a close sign and that has no aria-label gets
 * aria-label and title "Close" (the language layer then shows it in Amharic or Arabic). Nothing else changes.
 * Off: ?adal_off=iconlabels.
 */
import { off } from './offSwitch.js'

const CLOSE = /^\s*[✕×✖]\s*$/
export function labelOne(el) {
  if (el?.tagName !== 'BUTTON' || el.hasAttribute('aria-label') || !CLOSE.test(el.textContent || '') || el.children.length) return false
  el.setAttribute('aria-label', 'Close')
  if (!el.hasAttribute('title')) el.setAttribute('title', 'Close')
  return true
}
export function labelAll(root) {
  if (root?.nodeType !== 1) return
  labelOne(root)
  root.querySelectorAll?.('button:not([aria-label])').forEach(labelOne)
}
export function startIconLabels(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.body || off('iconlabels')) return
  labelAll(doc.body)
  new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(labelAll) }).observe(doc.body, { subtree: true, childList: true })
}
