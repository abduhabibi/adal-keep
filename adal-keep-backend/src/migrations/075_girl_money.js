/**
 * 075 — Money per girl (services/money.js, the owner 2026-12-03): the kinds of money (broker commission, medical
 * fee, Musaned fee, other costs, received from the agent — editable) and each girl's lines. Text ids, so two PCs
 * adding lines at once never take the same id; one-column keys, so the PCs copy them like the rest.
 */
export async function up(knex) {
  if (!(await knex.schema.hasTable('money_types'))) {
    await knex.schema.createTable('money_types', t => {
      t.string('id').primary(); t.string('name', 80).notNullable(); t.string('kind', 10).notNullable()   // cost | income
      t.integer('sort').defaultTo(0); t.integer('active').defaultTo(1); t.string('updated_at')
    })
    const now = new Date().toISOString()
    await knex('money_types').insert([
      { id: 'broker_commission', name: 'Broker commission', kind: 'cost', sort: 1, active: 1, updated_at: now },
      { id: 'medical_fee', name: 'Medical fee', kind: 'cost', sort: 2, active: 1, updated_at: now },
      { id: 'musaned_fee', name: 'Musaned fee', kind: 'cost', sort: 3, active: 1, updated_at: now },
      { id: 'other_costs', name: 'Other costs', kind: 'cost', sort: 4, active: 1, updated_at: now },
      { id: 'from_agent', name: 'Received from the agent', kind: 'income', sort: 5, active: 1, updated_at: now },
    ])
  }
  if (!(await knex.schema.hasTable('money_lines'))) {
    await knex.schema.createTable('money_lines', t => {
      t.string('id').primary(); t.integer('profile_id').notNullable().index(); t.string('type_id').notNullable()
      t.float('amount').notNullable(); t.string('currency', 8).defaultTo('ETB'); t.string('note', 300)
      t.string('day', 10); t.string('by', 120); t.string('created_at'); t.string('deleted_at')
    })
  }
}
export async function down(knex) { await knex.schema.dropTableIfExists('money_lines'); await knex.schema.dropTableIfExists('money_types') }
