// The faithful Refine with raw pixels between its steps (2026-12-01): exactly the same picture, less work.
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { refineFaithful } from '../src/services/faithfulRefine.js'

test('raw steps give the very same pixels as before (ADAL_REFINE_RAW=0), at every size', async () => {
  const w = 300, h = 400, px = Buffer.alloc(w * h * 3)
  for (let i = 0; i < px.length; i++) px[i] = (i * 37 + (i % 251) * 11) & 255
  const input = await sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 70 }).toBuffer()
  for (const size of ['original', '2k']) {
    const a = await refineFaithful(input, { size })
    process.env.ADAL_REFINE_RAW = '0'
    const b = await refineFaithful(input, { size })
    delete process.env.ADAL_REFINE_RAW
    assert.equal(a.width, b.width); assert.equal(a.height, b.height)
    assert.ok((await sharp(a.buf).raw().toBuffer()).equals(await sharp(b.buf).raw().toBuffer()), `${size}: pixels differ`)
  }
})
