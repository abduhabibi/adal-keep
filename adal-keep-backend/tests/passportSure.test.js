// The owner, 2026-12-01: a fast passport read, and the date of issue / place of birth never missing.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import sharp from 'sharp'
import { quickMrz, stopMrzReader } from '../src/services/quickMrz.js'
import { readVisual, stopVisualReader, issueLoose, issueFromExpiry } from '../src/services/passportVisual.js'

const SAMPLE = new URL('./fixtures/sample-passport.jpg', import.meta.url).pathname
test.after(async () => { await stopMrzReader(); await stopVisualReader() })

test('a crooked phone photo (the passport 3° off, on a table) is straightened and read on this PC, its details too', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'))
  const file = path.join(dir, 'table.jpg')
  const page = await sharp(SAMPLE).resize({ width: 2600 }).rotate(3, { background: '#7a6a55' }).toBuffer()
  await sharp({ create: { width: 4032, height: 3024, channels: 3, background: '#7a6a55' } }).composite([{ input: page, left: 500, top: 450 }]).jpeg({ quality: 85 }).toFile(file)
  assert.equal(await quickMrz(file), null)   // straight crops only (as before): not read
  const q = await quickMrz(file, { skews: [-1.5, 1.5, -3, 3] })
  assert.equal(q?.fields?.passport_number, 'L898902C3')
  assert.ok(q.skew, 'the angle it was straightened by')
  const v = await readVisual(file, q)
  assert.equal(v?.place_of_birth, 'ADDIS ABABA'); assert.equal(v?.date_of_issue, '2007-04-16')
  fs.rmSync(dir, { recursive: true, force: true })
})

const line = (text, y) => ({ text, bbox: { x0: 100, x1: 400, y0: y, y1: y + 20 } })
test('a labelled date of issue a few days off the exact 5 years: taken, to be checked; far off: not', () => {
  const known = { date_of_birth: '1995-03-02', date_of_expiry: '2029-06-11' }
  assert.equal(issueLoose([line('Date of Issue', 10), line('18 JUN 2024', 40)], known), '2024-06-18')
  assert.equal(issueLoose([line('Date of Issue', 10), line('18 JUN 2021', 40)], known), '')
  assert.equal(issueLoose([line('18 JUN 2024', 40)], known), '')   // no label: never
})

test('no date of issue anywhere: worked out from the expiry (Ethiopian, 5 years), with its off switches', () => {
  assert.equal(issueFromExpiry('2012-04-15'), '2007-04-16')
  assert.equal(issueFromExpiry('2029-06-11', 'ETH'), '2024-06-12')
  assert.equal(issueFromExpiry('2029-06-11', 'KEN'), '')
  assert.equal(issueFromExpiry('2032-06-11'), '')   // would be in the future
  process.env.ADAL_ISSUE_FROM_EXPIRY = '0'; assert.equal(issueFromExpiry('2012-04-15'), ''); delete process.env.ADAL_ISSUE_FROM_EXPIRY
  process.env.ADAL_ISSUE_PLEASE_CHECK = '0'; assert.equal(issueFromExpiry('2012-04-15'), ''); delete process.env.ADAL_ISSUE_PLEASE_CHECK
})
