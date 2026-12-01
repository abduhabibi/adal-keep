import test from 'node:test'
import assert from 'node:assert/strict'

const C = await import('../src/services/capacity.js')
const { createRunQueue } = await import('../src/services/runQueue.js')

test('the number for the office PCs', () => {
  // DESKTOP-1ACAO6S: AMD A4-5300B, 1 core / 2 threads, 7.2 GB, 2.7 GB free, the robot browser ~520 MB (5 standing tabs).
  const a = C.capacityOf({ threads: 2, totalMB: 7372, freeMB: 2765, browserMB: 520, tabMB: C.tabFromBrowser({ mb: 520, tabs: 5 }), cap: undefined })
  assert.equal(a.n, 2); assert.equal(a.byCpu, 2); assert.ok(a.byRam >= 2, JSON.stringify(a))
  // DESKTOP-RPFQ8LN: 4 GB, 0.6 GB free.
  const b = C.capacityOf({ threads: 4, totalMB: 4096, freeMB: 614, browserMB: 520, tabMB: 260, cap: undefined })
  assert.equal(b.n, 1)
  // A strong PC: 8 threads, 16 GB, 10 GB free → 8; 16 threads, 32 GB → never over 10.
  assert.equal(C.capacityOf({ threads: 8, totalMB: 16384, freeMB: 10240, cap: undefined }).n, 8)
  assert.equal(C.capacityOf({ threads: 16, totalMB: 32768, freeMB: 28000, cap: undefined }).n, 10)
  // Off: one at a time; a number caps it.
  assert.equal(C.capacityOf({ threads: 8, totalMB: 16384, freeMB: 10240, cap: '0' }).n, 1)
  assert.equal(C.capacityOf({ threads: 8, totalMB: 16384, freeMB: 10240, cap: '3' }).n, 3)
  // One run tab is never counted under 250 MB.
  assert.equal(C.capacityOf({ threads: 10, totalMB: 8192, freeMB: 4096, tabMB: 50, cap: undefined }).tabMB, 250)
})

test('live: no new run while the processor or memory is tight; at least one always', () => {
  assert.deepEqual(C.mayStartMore({ working: 0, n: 1, cpu: 0.99, freeMB: 100, totalMB: 4096 }), { ok: true })
  assert.equal(C.mayStartMore({ working: 1, n: 2, cpu: 0.4, freeMB: 2700, totalMB: 7372 }).ok, true)
  assert.match(C.mayStartMore({ working: 1, n: 2, cpu: 0.9, freeMB: 2700, totalMB: 7372 }).why, /processor/)
  assert.match(C.mayStartMore({ working: 1, n: 2, cpu: 0.4, freeMB: 900, totalMB: 7372 }).why, /MB free/)
  assert.equal(C.mayStartMore({ working: 2, n: 2, cpu: 0.1, freeMB: 5000, totalMB: 7372 }).ok, false)
  assert.match(C.capacityLine({ n: 2, threads: 2, totalMB: 7372, freeMB: 2765 }), /^This PC can do 2 robots at once — 2 processor threads, 7\.2 GB memory/)
})

// A full queue: 6 runs waiting (two on the same girl), the PC's number given live.
function fullQueue(n) {
  const jobs = [1, 2, 3, 4, 5, 6].map(id => ({ id, workflow_id: id % 2 ? 'musaned_add_candidate' : 'wafid_book', profile_id: id === 2 ? 1 : id }))
  const started = [], ends = new Map()
  const q = createRunQueue({
    max: () => n.value,
    claimNext: async (exclude, lanes, profiles) => jobs.find(j => !exclude.includes(j.id) && !started.includes(j.id) && !profiles.has(j.profile_id)) || null,
    runJob: (job) => { started.push(job.id); return new Promise(r => ends.set(job.id, r)) },
    log: () => {},
  })
  return { q, started, ends }
}
const tick = () => new Promise(r => setTimeout(r, 20))

test('a 2-thread / 7 GB PC: two at once from a full queue, never the same girl twice; the next starts when one ends', async () => {
  const n = { value: C.capacityOf({ threads: 2, totalMB: 7372, freeMB: 2765, browserMB: 520, tabMB: 260, cap: undefined }).n }
  const { q, started, ends } = fullQueue(n)
  await q.drain(); await tick()
  assert.deepEqual(started, [1, 3], 'runs 1 and 3 — run 2 is the same girl as run 1')
  ends.get(1)(); await tick(); await q.drain(); await tick()
  assert.deepEqual(started, [1, 3, 2])
})

test('a 4 GB PC: one at a time', async () => {
  const n = { value: C.capacityOf({ threads: 4, totalMB: 4096, freeMB: 614, browserMB: 520, tabMB: 260, cap: undefined }).n }
  const { q, started } = fullQueue(n)
  await q.drain(); await tick()
  assert.deepEqual(started, [1])
})

test('lowered live: the working runs go on, the next waits until there is room', async () => {
  const n = { value: 3 }
  const { q, started, ends } = fullQueue(n)
  await q.drain(); await tick()
  assert.deepEqual(started, [1, 3, 4])
  n.value = 1   // memory got tight
  ends.get(1)(); await tick(); await q.drain(); await tick()
  assert.deepEqual(started, [1, 3, 4], 'none stopped, none started (2 still working, the number is 1)')
  ends.get(3)(); ends.get(4)(); await tick(); await q.drain(); await tick()
  assert.deepEqual(started, [1, 3, 4, 2], 'room again: the next one')
  assert.equal(q.snapshot().max, 1)
})
