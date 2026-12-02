/**
 * 074 — The agency's one portal password (services/agencyPassword.js): every portal account without a password of its own
 * signs in with it. One row (id 1); its password is sealed by the vault like the account tables' (services/accountVault.js).
 */
export async function up(knex) {
  if (await knex.schema.hasTable('agency_password')) return
  await knex.schema.createTable('agency_password', t => {
    t.integer('id').primary()
    t.text('password')
    t.string('updated_at')
  })
}
export async function down(knex) { await knex.schema.dropTableIfExists('agency_password') }
