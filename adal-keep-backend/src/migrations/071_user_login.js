/**
 * Sign in with a username and password (services/userLogin.js): Adal Keep Admin can turn a user off,
 * and each user's own key for the long-lived sign-in (it stays through a new password).
 */
export async function up(knex) {
  if (!(await knex.schema.hasTable('users'))) return
  if (!(await knex.schema.hasColumn('users', 'login_disabled'))) await knex.schema.table('users', t => { t.boolean('login_disabled').defaultTo(false) })
  if (!(await knex.schema.hasColumn('users', 'login_secret'))) await knex.schema.table('users', t => { t.string('login_secret') })
}
export async function down() {}
