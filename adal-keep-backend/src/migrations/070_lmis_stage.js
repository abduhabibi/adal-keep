/**
 * A girl's stage on LMIS, read by itself from LMIS's own list (services/lmisStatus.js), and when it last changed.
 */
export async function up(knex) {
  if (!(await knex.schema.hasTable('profiles'))) return
  if (!(await knex.schema.hasColumn('profiles', 'lmis_stage'))) await knex.schema.table('profiles', t => { t.string('lmis_stage') })
  if (!(await knex.schema.hasColumn('profiles', 'lmis_stage_at'))) await knex.schema.table('profiles', t => { t.string('lmis_stage_at') })
}
export async function down() {}
