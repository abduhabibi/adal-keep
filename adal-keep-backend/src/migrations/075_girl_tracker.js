/**
 * 075 — The girl tracker (services/girlTracker.js, the owner 2026-12-03): when each of her steps started
 * (girl_stage_times), her own details kept as key → value (girl_info: the steps after Wafid, the dates that run out,
 * the documents ticked, her family and consent), and the follow-up calls after she arrived (girl_calls).
 * Tables of their own: the profiles table is left as it is.
 */
export async function up(knex) {
  if (!(await knex.schema.hasTable('girl_stage_times'))) await knex.schema.createTable('girl_stage_times', t => {
    t.increments('id'); t.integer('profile_id').notNullable().index(); t.string('stage').notNullable()
    t.string('started_at').notNullable(); t.string('ended_at')
  })
  if (!(await knex.schema.hasTable('girl_info'))) await knex.schema.createTable('girl_info', t => {
    t.increments('id'); t.integer('profile_id').notNullable().index(); t.string('key').notNullable(); t.text('value')
    t.string('updated_at'); t.string('updated_by'); t.unique(['profile_id', 'key'])
  })
  if (!(await knex.schema.hasTable('girl_calls'))) await knex.schema.createTable('girl_calls', t => {
    t.increments('id'); t.integer('profile_id').notNullable().index(); t.string('at').notNullable(); t.string('by'); t.text('note')
  })
}
export async function down(knex) {
  for (const t of ['girl_stage_times', 'girl_info', 'girl_calls']) await knex.schema.dropTableIfExists(t)
}
