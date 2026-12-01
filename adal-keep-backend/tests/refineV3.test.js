// Refine v3 (the owner, 2026-12-01: "I can't see the difference" on a 331×346 photo).
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { refineV3, v3On, deblock } from '../src/services/refineV3.js'

/** A made-up portrait (no real person): a backdrop, an oval face with eyes and brows, shoulders; small and JPEG-blocky. */
async function portrait(w = 331, h = 346, q = 30) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#dfe3ea"/>
    <ellipse cx="${w / 2}" cy="${h * 0.42}" rx="${w * 0.26}" ry="${h * 0.3}" fill="#9a6440"/>
    <ellipse cx="${w * 0.41}" cy="${h * 0.38}" rx="12" ry="6" fill="#fff"/><circle cx="${w * 0.41}" cy="${h * 0.38}" r="4" fill="#222"/>
    <ellipse cx="${w * 0.59}" cy="${h * 0.38}" rx="12" ry="6" fill="#fff"/><circle cx="${w * 0.59}" cy="${h * 0.38}" r="4" fill="#222"/>
    <path d="M${w * 0.36} ${h * 0.33} q 16 -8 30 0 M${w * 0.54} ${h * 0.33} q 16 -8 30 0" stroke="#3a2418" stroke-width="3" fill="none"/>
    <path d="M${w * 0.44} ${h * 0.55} q ${w * 0.06} 12 ${w * 0.12} 0" stroke="#5a3020" stroke-width="3" fill="none"/>
    <ellipse cx="${w / 2}" cy="${h * 1.05}" rx="${w * 0.5}" ry="${h * 0.25}" fill="#3e5b7e"/></svg>`
  return sharp(Buffer.from(svg)).blur(0.9).jpeg({ quality: q }).toBuffer()
}

test('a small blocky photo: twice as big, sharper than a plain enlargement, provably the same picture', async () => {
  const r = await refineV3(await portrait())
  assert.equal(r.width, 662); assert.equal(r.height, 692); assert.equal(r.scale, 2)
  assert.ok(r.check.sharpness.after > r.check.sharpness.plain * 1.3, JSON.stringify(r.check.sharpness))
  assert.equal(r.check.same.ok, true, JSON.stringify(r.check.same))
  const m = await sharp(r.buf).metadata(); assert.equal(m.format, 'jpeg'); assert.equal(m.width, 662)
})

test('a big photo keeps its size (never smaller, nothing added); "same size" too', async () => {
  const r = await refineV3(await portrait(1000, 1200, 85))
  assert.equal(r.width, 1000); assert.equal(r.scale, 1); assert.equal(r.check.same.ok, true)
  const s = await refineV3(await portrait(), { size: 'original' })
  assert.equal(s.width, 331)
})

test('deblock evens a small step at a block border, leaves a real edge', () => {
  const w = 16, h = 1, y = new Float32Array(16)
  for (let i = 0; i < 16; i++) y[i] = i < 8 ? 100 : 108
  deblock(y, w, h); assert.ok(Math.abs(y[8] - y[7]) < 4)
  for (let i = 0; i < 16; i++) y[i] = i < 8 ? 40 : 200
  deblock(y, w, h); assert.equal(y[8] - y[7], 160)
})

test('off switch', () => { assert.equal(v3On({}), true); assert.equal(v3On({ ADAL_REFINE_V3: '0' }), false) })
