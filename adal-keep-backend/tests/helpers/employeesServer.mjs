// A small Adal Keep server with only the employees routes, on a database file given by SQLITE_PATH (tests: a restart is
// this process ended and started again). Prints "port <n>" when it listens.
import express from 'express'
import knex from 'knex'
const db = knex({ client: 'sqlite3', connection: { filename: process.env.SQLITE_PATH }, useNullAsDefault: true })
const { ensureTenancySchema } = await import('../../src/services/tenancy.js')
const { ensureStaffRoles } = await import('../../src/services/staffRoles.js')
await ensureTenancySchema(db)
if (!(await db.schema.hasTable('settings'))) await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.timestamps(true, true) })
await ensureStaffRoles(db)
const { default: employees } = await import('../../src/routes/employees.js')
const app = express(); app.use(express.json()); app.locals.db = db
app.use('/api/employees', employees)
const s = app.listen(0, '127.0.0.1', () => console.log(`port ${s.address().port}`))
