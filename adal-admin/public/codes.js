// Sign-in codes (PCs / Fleet → Sign-in codes): the one Adal number's waiting sign-ins of every agency, the codes that
// matched no sign-in (10 minutes, only here), and the codes phone (codes.mjs; supabase/code-router.sql).
window.codesView = async function codesView() {
  $('#title').textContent = 'Sign-in codes — the Adal number'
  let C
  try { C = await api('/api/codes') } catch (e) { $('#table').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return }
  if (tab !== 'codes') return
  if (C.error) { $('#table').innerHTML = `<p class="bad">${esc(C.error)}</p>`; return }
  const SITE = { lmis: 'LMIS', musaned: 'Musaned', tasheer: 'Tasheer', mofa: 'Enjaz', wafid: 'Wafid' }
  const site = (k) => esc(SITE[k] || k || '—')
  $('#table').innerHTML = `
    <section style="margin-bottom:18px"><h3>Waiting for a code <span class="muted" style="font-size:13px">${C.waits.length}</span></h3>
      ${C.waits.length ? `<table><tr><th>Agency</th><th>Site</th><th>Account</th><th>Number the site shows</th><th>PC</th><th>Run</th><th>Since</th></tr>
        ${C.waits.map(w => `<tr><td>${esc(w.agency)}</td><td>${site(w.site)}</td><td>${esc(w.account || '—')}</td><td>${esc(w.masked || '—')}</td><td class="muted">${esc(w.pc || '')}</td><td class="muted">${esc(w.run_id || '')}</td><td class="muted">${ago(w.since)} ago</td></tr>`).join('')}</table>`
        : '<p class="muted">No sign-in waits for a code now.</p>'}</section>
    <section style="margin-bottom:18px"><h3>Codes with no waiting sign-in <span class="muted" style="font-size:13px">kept 10 minutes, seen only here</span></h3>
      ${C.loose.length ? `<table><tr><th>Code</th><th>Site</th><th>From</th><th>SIM</th><th>Why</th><th>When</th></tr>
        ${C.loose.map(l => `<tr><td><b>${esc(l.code)}</b></td><td>${site(l.site)}</td><td class="muted">${esc(l.sender || '')}</td><td class="muted">${esc(l.sim || '')}</td><td style="font-size:12px">${esc(l.why)}</td><td class="muted">${ago(l.got_at)} ago</td></tr>`).join('')}</table>`
        : '<p class="muted">None in the last 10 minutes.</p>'}</section>
    <section><h3>The codes phone</h3>
      ${C.phones.length ? `<table><tr><th>Name</th><th>Device</th><th>Paired to</th><th>User id</th><th></th></tr>
        ${C.phones.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.device || '—')}</td><td class="muted">${esc(p.of || '—')}</td><td class="muted" style="font-size:11px">${esc(p.user_id)}</td><td><button data-rm="${esc(p.user_id)}">Remove</button></td></tr>`).join('')}</table>`
        : '<p class="bad">No codes phone yet: no code can be handed in.</p>'}
      <p style="margin-top:8px"><input id="cp-id" placeholder="The phone's user id" style="width:320px"> <input id="cp-name" placeholder="Name" value="Adal codes phone"> <button id="cp-add">Make it the codes phone</button></p>
      <p class="muted" style="font-size:12px">On that phone: Settings → This phone → "Send LMIS codes to Adal Keep" on, then "This phone receives codes for all agencies".</p></section>`
  $('#cp-add').onclick = async () => { try { await api('/api/codes/phone', { user_id: $('#cp-id').value, name: $('#cp-name').value }); toast('Codes phone added'); codesView() } catch (e) { toast(e.message) } }
  for (const b of document.querySelectorAll('[data-rm]')) b.onclick = async () => { try { await api('/api/codes/phone/remove', { user_id: b.dataset.rm }); codesView() } catch (e) { toast(e.message) } }
}
