// The PC hands out the experience countries and says which build of the pages it serves; off: ADAL_LIVE_LISTS=0.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import express from 'express'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'))
fs.writeFileSync(path.join(dir, 'index.html'), '<html><script type="module" src="/assets/index-Ab12Cd34.js"></script></html>')
const serve = async (fn) => {
  const { default: router } = await import('../src/routes/newProfile.js')
  const app = express(); app.locals.frontendDir = dir; app.use('/api', router)
  const server = http.createServer(app).listen(0)
  try { await fn(`http://127.0.0.1:${server.address().port}/api`) } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }) }
}
test('countries (with Beirut and Lebanon) and the pages build are handed out; off says so', async () => {
  await serve(async (base) => {
    const c = await (await fetch(`${base}/experience-countries`)).json()
    assert.equal(c.enabled, true); assert.ok(c.countries.includes('Beirut') && c.countries.includes('Lebanon'))
    assert.equal((await (await fetch(`${base}/pages-version`)).json()).build, 'Ab12Cd34')
    process.env.ADAL_LIVE_LISTS = '0'
    try {
      assert.equal((await (await fetch(`${base}/experience-countries`)).json()).enabled, false)
      assert.equal((await (await fetch(`${base}/pages-version`)).json()).enabled, false)
    } finally { delete process.env.ADAL_LIVE_LISTS }
  })
})
