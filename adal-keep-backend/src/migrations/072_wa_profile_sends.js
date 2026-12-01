/**
 * 072 — Profiles sent on WhatsApp to any chat (services/waProfile.js): one row per girl per send,
 * what went (CV, photos, passport, text) and to which chat; shown in her day-by-day record.
 */
export async function up(knex) {
  if (await knex.schema.hasTable('wa_profile_sends')) return
  await knex.schema.createTable('wa_profile_sends', t => {
    t.increments('id').primary()
    t.integer('profile_id').index()
    t.string('chat_id')
    t.string('chat_name')
    t.text('items')
    t.text('message_ids')
    t.string('status').defaultTo('sent')   // sent · failed
    t.text('error')
    t.string('sent_by')
    t.string('sent_from')
    t.string('sent_at')
  })
}
export async function down(knex) { await knex.schema.dropTableIfExists('wa_profile_sends') }
