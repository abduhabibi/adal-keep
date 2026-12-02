// Two PCs change the same field before they copy: the newer stays on both, the other is kept (sync_conflicts,
// kind 'field'), never silently lost; one PC after the other (the normal case) keeps nothing extra.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { makePC, syncPair, scratch } from './helpers/syncPCs.js'

process.env.ADAL_SYNC_ID = path.join(scratch('losers-id'), 'sync-id.json')
const pause = (ms) => new Promise(r => setTimeout(r, ms))
const kept = async (pc) => (await pc.db.raw(`SELECT tbl, rid, kind, data FROM sync_conflicts WHERE kind = 'field'`)).map(r => ({ ...r, data: JSON.parse(r.data) }))

async function twoPCs(t) {
  const a = await makePC('A', { slot: 1 }), b = await makePC('B', { slot: 2 })
  t.after(() => Promise.all([a.close(), b.close()]))
  const [id] = await a.app('profiles').insert({ full_name: 'Amina', phone_number: '0911000000' })
  await syncPair(a, b)
  return { a, b, id }
}

test('the same field changed on both PCs before they copy: the newer stays, the other is kept', async (t) => {
  const { a, b, id } = await twoPCs(t)
  await a.app('profiles').where({ id }).update({ phone_number: '0911111111' })
  await pause(5)
  await b.app('profiles').where({ id }).update({ phone_number: '0922222222' })
  await syncPair(a, b)
  for (const pc of [a, b]) assert.equal((await pc.app('profiles').where({ id }).first()).phone_number, '0922222222')
  const all = [...await kept(a), ...await kept(b)]
  assert.equal(all.length, 1)
  assert.equal(all[0].tbl, 'profiles'); assert.equal(String(all[0].rid), String(id))
  assert.deepEqual([all[0].data.col, all[0].data.kept, all[0].data.other_value], ['phone_number', '0922222222', '0911111111'])
})

test('one after the other (copied in between): nothing kept extra; the switch off: nothing kept', async (t) => {
  const { a, b, id } = await twoPCs(t)
  await a.app('profiles').where({ id }).update({ phone_number: '0933' }); await syncPair(a, b)
  await b.app('profiles').where({ id }).update({ phone_number: '0944' }); await syncPair(a, b)
  await a.app('profiles').where({ id }).update({ full_name: 'Amina T' }); await syncPair(a, b)
  assert.deepEqual([...await kept(a), ...await kept(b)], [])
  process.env.ADAL_KEEP_LOSERS = '0'
  try {
    await a.app('profiles').where({ id }).update({ phone_number: '1' }); await pause(5)
    await b.app('profiles').where({ id }).update({ phone_number: '2' }); await syncPair(a, b)
    assert.deepEqual([...await kept(a), ...await kept(b)], [])
  } finally { delete process.env.ADAL_KEEP_LOSERS }
})
