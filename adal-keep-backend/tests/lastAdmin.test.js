/**
 * lastAdmin.test.js — the last Admin is never deleted (nobody would be left to manage employees, roles, Settings);
 * an Admin with another Admin beside her, or a non-Admin, can be; ADAL_LAST_ADMIN_GUARD=0 deletes as before.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.ACCOUNT_VAULT_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-')), 'k')
const { default: express } = await import('express')
const { default: knex } = await import('knex')
const { ensureTenancySchema } = await import('../src/services/tenancy.js')
const { listRoles, ensureStaffRoles } = await import('../src/services/staffRoles.js')
const { default: employeesRouter } = await import('../src/routes/employees.js')

async function office() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await ensureTenancySchema(db)
  await db('companies').insert({ name: 'Test agency' })
  await ensureStaffRoles(db)
  await db('users').insert([{ name: 'Abebe', username: 'abebe', role: 'employee', company_id: 1 }, { name: 'Sara', username: 'sara', role: 'employee', company_id: 1 }])
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api/employees', employeesRouter)
  const server = app.listen(0)
  const del = async (id) => (await fetch(`http://127.0.0.1:${server.address().port}/api/employees/${id}`, { method: 'DELETE' })).status
  const roleId = async (preset) => (await listRoles(db)).find(r => r.preset === preset).id
  return { db, del, roleId, close: async () => { server.close(); await db.destroy() } }
}

test('the last Admin is refused; a non-Admin is not', async () => {
  const o = await office()
  try {
    await o.db('users').where({ name: 'Sara' }).update({ role_id: await o.roleId('office') })
    const abebe = (await o.db('users').where({ name: 'Abebe' }).first()).id
    const sara = (await o.db('users').where({ name: 'Sara' }).first()).id
    assert.equal(await o.del(abebe), 400)
    assert.notEqual(await o.del(sara), 400)     // past the guard (to the Trash)
  } finally { await o.close() }
})

test('two Admins: one may go', async () => {
  const o = await office()
  try { assert.notEqual(await o.del((await o.db('users').where({ name: 'Abebe' }).first()).id), 400) } finally { await o.close() }
})

test('ADAL_LAST_ADMIN_GUARD=0: as before', async () => {
  const o = await office()
  process.env.ADAL_LAST_ADMIN_GUARD = '0'
  try {
    await o.db('users').where({ name: 'Sara' }).update({ role_id: await o.roleId('office') })
    assert.notEqual(await o.del((await o.db('users').where({ name: 'Abebe' }).first()).id), 400)
  } finally { delete process.env.ADAL_LAST_ADMIN_GUARD; await o.close() }
})
