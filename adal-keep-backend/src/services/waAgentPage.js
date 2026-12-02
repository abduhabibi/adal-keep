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

/**
 * Which agent has which girls to choose from (the owner, 2026-12-02: "show me which agents have which available
 * profiles"): for each active agent, the ready girls (the page's own list — CV made, in Musaned's Waiting, not
 * chosen) whose CV that agent was not sent yet (a failed send does not count as sent). Names only, no photos.
 * The ready list once, then one query for every agent's sends — no round trip per agent.
 * Off: ADAL_WA_AGENT_PROFILES=0 (or the whole page off) — 404, the page shows no "By agent" part.
 */
export const agentProfilesOn = (env = process.env) => waPageOn(env) && env.ADAL_WA_AGENT_PROFILES !== '0'
export async function agentProfiles(db, key) {
  if (!agentProfilesOn()) throw Object.assign(new Error('The agents\' list is switched off on this PC'), { status: 404 })
  const W = await import('./whatsapp.js')
  const [ready, agents] = await Promise.all([
    W.available(db, key),
    W.agentsOf(db, key).where('active', 1).orderBy('name').select('id', 'name', 'chat_id', 'musaned_office'),
  ])
  const had = new Map(agents.map(a => [a.id, new Set()]))
  const ids = ready.map(r => r.id)
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db('whatsapp_sends').whereIn('profile_id', ids.slice(i, i + 500)).whereNot('status', 'failed').distinct('agent_id', 'profile_id')
    for (const r of rows) had.get(r.agent_id)?.add(r.profile_id)
  }
  return agents.map(a => ({
    id: a.id, name: a.name, number: String(a.chat_id || '').replace(/@.*$/, ''), office: a.musaned_office || '',
    profiles: ready.filter(r => !had.get(a.id).has(r.id)).map(r => ({ id: r.id, full_name: r.full_name, passport_number: r.passport_number || '' })),
  }))
}
