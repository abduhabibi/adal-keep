/**
 * setupChecklist.test.js — the new agency's checklist: an empty install shows what is missing; once the agency, a
 * portal account and a second person are there those are done; a check that cannot be read says "not known" and the
 * rest still show; ADAL_SETUP_CHECKLIST=0 shows nothing. Read only (nothing is written by it).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'os'
import path from 'path'
import fs from 'fs'
import knex from 'knex'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-list-'))
process.env.ACCOUNT_VAULT_KEY = path.join(tmp, 'k')
process.env.ADAL_BACKUP_STATE = path.join(tmp, 'backup-state.json')
process.env.SECRETS_PATH = path.join(tmp, 'secrets.enc')
const sc = await import('../src/services/setupChecklist.js')
// WhatsApp and the backup read this PC's own files: never in a test.
sc.CHECKS.whatsapp = async () => ({ done: false, detail: 'Not linked yet' })
sc.CHECKS.backup = async () => ({ done: false, detail: 'No backup made yet' })

async function scratch() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.raw('create table companies (id integer primary key, name text, phone1 text, phone2 text, phone3 text)')
  await db.raw('create table users (id integer primary key, name text)')
  await db.raw('create table musaned_accounts (id integer primary key, name text, password text)')
  return db
}
const byKey = (r) => Object.fromEntries(r.items.map(i => [i.key, i]))

test('an empty install: what is missing is said, the PCs are optional', async () => {
  const db = await scratch()
  try {
    const r = await sc.setupChecklist(db)
    assert.equal(r.on, true)
    assert.deepEqual(r.items.map(i => i.key), ['agency', 'portals', 'employees', 'whatsapp', 'backup', 'pcs'])
    const k = byKey(r)
    assert.equal(k.agency.done, false); assert.match(k.agency.detail, /name/)
    assert.equal(k.portals.done, false)
    assert.equal(k.employees.done, false)
    assert.equal(k.pcs.optional, true)
  } finally { await db.destroy() }
})

test('agency, a portal account and a second person: done', async () => {
  const db = await scratch()
  try {
    await db('companies').insert({ name: 'Nuzla', phone1: '0911' })
    await db('musaned_accounts').insert({ name: 'Nuzla Musaned', password: 'enc:v1:x' })
    await db('users').insert([{ name: 'Owner' }, { name: 'Staff' }])
    const k = byKey(await sc.setupChecklist(db))
    assert.equal(k.agency.done, true); assert.equal(k.agency.detail, 'Nuzla')
    assert.equal(k.portals.done, true); assert.equal(k.portals.detail, 'Musaned')
    assert.equal(k.employees.done, true)
    assert.ok(!JSON.stringify(k).includes('enc:v1'))
  } finally { await db.destroy() }
})

test('a check that cannot be read says "not known"; the others still show', async () => {
  const db = await scratch()
  await db.raw('drop table users')
  try {
    const k = byKey(await sc.setupChecklist(db))
    assert.equal(k.employees.unknown, true)
    assert.equal(k.agency.unknown, false)
  } finally { await db.destroy() }
})

test('ADAL_SETUP_CHECKLIST=0: switched off', () => {
  process.env.ADAL_SETUP_CHECKLIST = '0'
  try { assert.equal(sc.setupChecklistOn(), false) } finally { delete process.env.ADAL_SETUP_CHECKLIST }
})
