// A typed number none answers (2026-12-01): the PCs found by their names and addresses, never a number.
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'os'
const D = await import('../src/services/discovery.js')

test("a reply: the PC's name, the agency's name, its address; this PC itself and others' replies left out", () => {
  const r = 'ADAL_KEEP_SERVER_V1|4000|192.168.1.12|Adal Nuzla|192.168.1.12|00:11:7f:b7:d8:40|DESKTOP-1ACAO6S'
  assert.deepEqual(D.nearbyOf(r, '192.168.1.12'), { pc: 'DESKTOP-1ACAO6S', name: 'Adal Nuzla', host: '192.168.1.12' })
  assert.equal(D.nearbyOf(r, '192.168.1.12', new Set(['192.168.1.12'])), null, 'not this PC itself')
  assert.equal(D.nearbyOf('SOMETHING_ELSE|1', '192.168.1.9'), null)
  assert.deepEqual(D.nearbyOf('ADAL_KEEP_SERVER_V1|4000|192.168.1.4|Adal Nuzla', '192.168.1.4').pc, '', 'an older server: no name, still listed')
})

test("this PC's reply carries its name and never a number", async () => {
  const dgram = (await import('dgram')).default
  const port = 46000 + Math.floor(Math.random() * 1000)
  D.startDiscoveryResponder?.({ port, getInfo: () => ({ company_name: 'Test Agency', port: 4000 }) })
  const sock = dgram.createSocket('udp4')
  const reply = await new Promise((ok) => {
    const t = setTimeout(() => ok(null), 2000)
    sock.on('message', (m) => { clearTimeout(t); ok(m.toString()) })
    sock.bind(() => setTimeout(() => sock.send(Buffer.from(D.DISCOVERY_REQUEST), port, '127.0.0.1'), 300))
  })
  sock.close(); D.stopDiscoveryResponder?.()
  assert.ok(reply, 'this PC answered')
  assert.equal(reply.split('|')[6], os.hostname().replace(/[|\s]+/g, ' ').trim().slice(0, 60))
  assert.ok(!/\b\d{5,6}\b/.test(reply.replace(/\d+\.\d+\.\d+\.\d+/g, '').replace(/\|4000\|/, '||')), 'no 5- or 6-digit number in the reply')
})
