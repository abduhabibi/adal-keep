/**
 * codes.mjs — Admin's "Sign-in codes" (the owner, 2026-12-01: one Adal number gets the sign-in codes of every agency;
 * supabase/code-router.sql): the sign-ins waiting for a code in every agency (site, account, masked number, since),
 * the codes that matched no sign-in (kept 10 minutes, seen only here), and which phone is the codes phone.
 * Never a code that was given to an agency (those are that agency's only).
 */
const isId = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ''))
export function codesApi({ rest }) {
  async function codes() {
    const fresh = new Date(Date.now() - 10 * 60e3).toISOString()
    let waits, loose, phones
    try {
      [waits, loose, phones] = await Promise.all([
        rest('GET', `adal_code_waits?since=gte.${fresh}&select=agency_id,site,account,masked,run_id,pc,since&order=since.asc`),
        rest('GET', `adal_code_loose?got_at=gte.${fresh}&select=id,code,site,sender,sim,why,got_at&order=got_at.desc`),
        rest('GET', 'adal_code_phones?select=user_id,name,added_at'),
      ])
    } catch (e) {
      return { error: /adal_code|schema cache|relation/i.test(e.message) ? 'Run adal-admin/supabase/code-router.sql in Supabase (SQL Editor) once.' : e.message }
    }
    const ids = [...new Set([...(waits || []).map(w => w.agency_id), ...(phones || []).map(p => p.user_id)])].filter(isId)
    const [ags, devs] = ids.length ? await Promise.all([
      rest('GET', `agencies?id=in.(${ids.join(',')})&select=id,name`).catch(() => []),
      rest('GET', `keep_devices?user_id=in.(${ids.join(',')})&select=user_id,agency_id,name`).catch(() => []),
    ]) : [[], []]
    const ag = new Map((ags || []).map(a => [a.id, a.name]))
    const dev = new Map((devs || []).map(d => [d.user_id, d]))
    return {
      at: new Date().toISOString(),
      waits: (waits || []).map(w => ({ ...w, agency: ag.get(w.agency_id) || w.agency_id })),
      loose: loose || [],
      phones: (phones || []).map(p => ({ ...p, device: dev.get(p.user_id)?.name || null, of: ag.get(dev.get(p.user_id)?.agency_id) || null })),
    }
  }
  async function addPhone(q, body) {
    const id = String(body?.user_id || '').trim()
    if (!isId(id)) throw Object.assign(new Error('The phone\'s user id (Authentication → Users, or the phone\'s row in the agency\'s phones)'), { status: 400 })
    await rest('POST', 'adal_code_phones?on_conflict=user_id', [{ user_id: id, name: String(body?.name || 'Adal codes phone').slice(0, 60) }], { Prefer: 'resolution=merge-duplicates,return=minimal' })
    return { ok: true }
  }
  async function removePhone(q, body) {
    const id = String(body?.user_id || '').trim()
    if (!isId(id)) throw Object.assign(new Error('No such phone'), { status: 400 })
    await rest('DELETE', `adal_code_phones?user_id=eq.${id}`)
    return { ok: true }
  }
  return { 'GET /api/codes': async () => codes(), 'POST /api/codes/phone': addPhone, 'POST /api/codes/phone/remove': removePhone }
}
