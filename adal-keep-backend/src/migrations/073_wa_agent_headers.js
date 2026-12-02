/**
 * 073 — Each WhatsApp agent's own header text (services/waAgentPage.js): the words that go above her CV to that
 * agent. A table of its own (the agents' table is left as it is).
 */
export async function up(knex) {
  if (await knex.schema.hasTable('wa_agent_headers')) return
  await knex.schema.createTable('wa_agent_headers', t => {
    t.integer('agent_id').primary()
    t.text('header_text')
    t.string('updated_at')
  })
}
export async function down(knex) { await knex.schema.dropTableIfExists('wa_agent_headers') }
