/**
 * cvFastOpen.test.js — the CV page opens fast (the owner, 2026-11-30): the preview's big pictures
 * go by address (the exact bytes, never smaller) with a tiny stand-in first; small ones stay inside;
 * off with ADAL_CV_FAST_OPEN=0.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.ADAL_CV_IMG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-img-'))
const F = await import('../src/services/cvFastOpen.js')

async function jpeg(w, h) {
  const sharp = (await import('sharp')).default
  const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919) % 251
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer()
}

test('big pictures by address with a stand-in first; the full one is the exact bytes; small ones stay; the address serves it', async () => {
  const big = await jpeg(600, 800), small = await jpeg(20, 20)
  const bigUri = `data:image/jpeg;base64,${big.toString('base64')}`, smallUri = `data:image/jpeg;base64,${small.toString('base64')}`
  const html = `<html><body><img src="${bigUri}" style="width:60mm"><img src="${smallUri}"><div style="background:url(${bigUri})"></div></body></html>`
  const first = await F.lightPreview(html, 'http://192.168.1.8:4000')
  assert.match(first, /<img src="http:\/\/192\.168\.1\.8:4000\/api\/cv\/img\/[a-f0-9]{24}\.jpg"/, 'the first look: the full picture by address at once (its stand-in is made behind)')
  let out = ''
  for (let i = 0; i < 50 && !/data-adal-full=/.test(out); i++) { await new Promise(r => setTimeout(r, 100)); out = await F.lightPreview(html, 'http://192.168.1.8:4000') }
  assert.ok(out.length < html.length / 5, `${out.length} vs ${html.length}`)
  const url = out.match(/data-adal-full="(http:\/\/192\.168\.1\.8:4000\/api\/cv\/img\/([a-f0-9]{24}\.jpg))"/)
  assert.ok(url, out.slice(0, 300))
  assert.match(out, /<img src="data:image\/jpeg;base64,[^"]{20,6000}" data-adal-full=/, 'a tiny stand-in in its place')
  assert.ok(out.includes(smallUri), 'a small picture stays inside the page')
  assert.ok(out.includes(`background:url(${url[1]})`), 'a CSS picture by its address')
  assert.match(out, /new Image\(\);f\.onload=function\(\)\{i\.src=u\}/, 'swapped only once it has arrived')
  // The address: exactly the bytes the CV has, kept by the browser.
  let sent = null, head = {}, type = null
  const res = { set: (k, v) => { head[k] = v; return res }, type: (t) => { type = t; return res }, status: (c) => ({ end: () => { sent = c } }), sendFile: (f) => { sent = fs.readFileSync(f) } }
  F.sendImage({ params: { name: url[2] } }, res)
  assert.ok(Buffer.isBuffer(sent) && sent.equals(big), 'never smaller: the same bytes')
  assert.match(head['Cache-Control'], /immutable/); assert.equal(type, 'image/jpeg')
  F.sendImage({ params: { name: '../etc/passwd' } }, res); assert.equal(sent, 400)
})

test('ADAL_CV_FAST_OPEN=0, or no origin: the page as before', async () => {
  const big = await jpeg(600, 800)
  const html = `<img src="data:image/jpeg;base64,${big.toString('base64')}">`
  assert.equal(await F.lightPreview(html, ''), html)
  process.env.ADAL_CV_FAST_OPEN = '0'
  try { assert.equal(await F.lightPreview(html, 'http://x'), html) } finally { delete process.env.ADAL_CV_FAST_OPEN }
})
