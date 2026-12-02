/**
 * The WhatsApp page (the owner, 2026-12-02): the girls ready for agents (Musaned done, CV made, nobody chose
 * her yet) listed on a page of their own instead of a "WhatsApp" tab on Profiles; tick them, press Send to
 * WhatsApp, pick the agents (or Select all), Send — the sending itself is the agents' send that was there
 * (whatsapp.js sendCV / sendMany: each agent's own CV design, the records, taking it back when she is chosen).
 * Added here: each agent's own header text, written above her name on what goes to that agent, and a line in
 * her day-by-day record for each agent ("CV sent to <agent> on WhatsApp, 14:20").
 * Off: ADAL_WA_PAGE=0 — the "WhatsApp" tab comes back, no page, no header, the caption as before.
 */
export const waPageOn = (env = process.env) => env.ADAL_WA_PAGE !== '0'

const hasTable = async (db) => db.schema.hasTable('wa_agent_headers').catch(() => false)

/** { agent_id: header text } */
export async function headers(db) {
  if (!(await hasTable(db))) return {}
  return Object.fromEntries((await db('wa_agent_headers').select('agent_id', 'header_text')).map(r => [r.agent_id, r.header_text || '']))
}
export async function setHeader(db, agentId, text) {
  if (!waPageOn()) throw Object.assign(new Error('The WhatsApp page is switched off on this PC'), { status: 404 })
  const id = Number(agentId)
  if (!id || !(await db('whatsapp_agents').where('id', id).first('id'))) throw Object.assign(new Error('No such agent'), { status: 404 })
  const t = String(text ?? '').trim().slice(0, 500)
  const row = { agent_id: id, header_text: t, updated_at: new Date().toISOString() }
  await db('wa_agent_headers').insert(row).onConflict('agent_id').merge()
  return row
}

/** What goes with her CV to this agent: the agent's header, then the caption as it was. Switched off: as it was. */
export async function captionFor(db, agent, before) {
  if (!waPageOn() || !agent?.id) return before
  try {
    if (!(await hasTable(db))) return before
    const h = (await db('wa_agent_headers').where('agent_id', agent.id).first('header_text'))?.header_text?.trim()
    return h ? `${h}\n${before}` : before
  } catch { return before }
}

/** Her CVs sent to agents, for her day-by-day record. */
export async function agentSendLines(db, profileId) {
  if (!waPageOn()) return []
  const rows = await db('whatsapp_sends').leftJoin('whatsapp_agents', 'whatsapp_agents.id', 'whatsapp_sends.agent_id')
    .where('whatsapp_sends.profile_id', profileId).where('whatsapp_sends.status', 'sent').whereNotNull('whatsapp_sends.template_id')
    .select('whatsapp_sends.sent_at', 'whatsapp_agents.name as agent').orderBy('whatsapp_sends.id', 'desc').limit(200).catch(() => [])
  return rows.map(r => {
    const t = new Date(r.sent_at)
    return { day: isNaN(t) ? '' : t.toLocaleDateString('en-CA'), at: r.sent_at, line: `CV sent to ${r.agent || 'an agent'} on WhatsApp${isNaN(t) ? '' : ', ' + t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }
  })
}
