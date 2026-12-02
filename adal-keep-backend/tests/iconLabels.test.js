// The ✕ buttons get a name (review 2026-12-02): aria-label and title "Close" when a button's whole text is a
// close sign and it has none; a labelled one, a word, or a button with an icon inside stays as it is.
import test from 'node:test'
import assert from 'node:assert/strict'

const { labelOne } = await import('../../adal-keep-frontend/src/lib/iconLabels.js')
const btn = (text, attrs = {}, children = []) => ({
  tagName: 'BUTTON', textContent: text, children, a: { ...attrs },
  hasAttribute(k) { return k in this.a }, setAttribute(k, v) { this.a[k] = v },
})

test('a ✕ or × button with no name is called "Close"', () => {
  for (const s of ['✕', ' × ', '✖']) { const b = btn(s); assert.equal(labelOne(b), true); assert.deepEqual(b.a, { 'aria-label': 'Close', title: 'Close' }) }
  const t = btn('✕', { title: 'Close the box' }); labelOne(t); assert.equal(t.a.title, 'Close the box', 'its own hover tip is kept')
})
test('anything else is left as it is', () => {
  for (const b of [btn('✕', { 'aria-label': 'Remove' }), btn('Close'), btn('X'), btn('✕', {}, [{}]), { tagName: 'SPAN', textContent: '✕' }]) {
    const before = JSON.stringify(b.a); assert.equal(labelOne(b), false); assert.equal(JSON.stringify(b.a), before)
  }
})
