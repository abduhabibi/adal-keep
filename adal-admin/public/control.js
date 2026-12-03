// Control room (control.mjs): every agency on one screen — PCs, the version on each, last seen, last backup, robot
// runs done / failed, and usage (girls, CVs, runs, WhatsApp sends, active employees, storage) for today / 7 / 30 days.
// Read only. Off: ADAL_ADMIN_CONTROL_ROOM=0.
window.controlView = async function controlView() {
  $('#title').textContent = 'Control room — every agency at a glance'
  let R
  try { R = await api('/api/control-room') } catch (e) { $('#table').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return }
  const M = await api('/api/months').catch(() => null)
  if (tab !== 'control') return
  if (!R.on) { $('#table').innerHTML = '<p class="muted">The control room is switched off (ADAL_ADMIN_CONTROL_ROOM=0).</p>'; return }
  const win = window.__controlWin || 'today'
  const mb = (b) => b == null ? '—' : b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`
  const n = (x) => x == null ? '<span class="muted">—</span>' : x[win]
  const sum = (k) => R.agencies.reduce((t, a) => t + (a.usage?.[k]?.[win] || 0), 0)
  const pcs = (a) => a.pcs.map(p => `<div style="font-size:12px;white-space:nowrap"><span class="dot ${p.online ? 'on' : ''}"></span> ${esc(p.name)} <span class="muted">${esc(String(p.version || '—').slice(0, 7))} · ${p.last_seen ? ago(p.last_seen) + ' ago' : '—'}</span>${p.failed_today ? ` <b class="bad">${p.failed_today} failed today</b>` : ''}${p.new_errors?.length ? ` <b class="bad">${p.new_errors.length} new errors</b>` : ''}${p.freeze ? ` <b class="bad">froze ${ago(p.freeze.at)} ago</b>` : ''}</div>`).join('') || '<span class="muted">no PC report yet</span>'
  const tot = (a) => M?.totals?.[a.id] || M?.totals?.[a.pc_number] || null
  const months = (a) => { const t = tot(a); return t ? `<b>${t.months}</b> <span class="muted" style="font-size:12px">· last ${new Date(t.last.given_at).toLocaleDateString()}</span>` : '<span class="muted">none</span>' }
  const rows = R.agencies.map(a => `<tr>
    <td><b>${esc(a.name)}</b><div class="muted" style="font-size:12px">PC ${esc(a.pc_number || '—')}${a.banned ? ' · <b class="bad">banned</b>' : ''}</div></td>
    <td>${pcs(a)}</td>
    <td class="${a.backup_old ? 'bad' : ''}">${a.last_backup ? ago(a.last_backup) + ' ago' : 'none'}</td>
    <td style="text-align:right">${n(a.usage.girls)}</td><td style="text-align:right">${n(a.usage.cvs)}</td>
    <td style="text-align:right">${a.usage.runs_done ? `${a.usage.runs_done[win]} <span class="${a.usage.runs_failed[win] ? 'bad' : 'muted'}">/ ${a.usage.runs_failed[win]} failed</span>` : n(a.usage.robot_runs)}</td>
    <td style="text-align:right">${n(a.usage.wa_sends)}</td><td style="text-align:right">${n(a.usage.active)}</td>
    <td style="text-align:right">${a.storage ? mb(a.storage.bytes) : '<span class="muted">—</span>'}</td>
    ${M?.on ? `<td style="white-space:nowrap">${months(a)} <button class="ghost" data-months="${esc(a.id)}" title="History, or give months">⋯</button></td>` : ''}</tr>`).join('')
  $('#table').innerHTML = `<div style="display:flex;gap:6px;align-items:center;margin-bottom:10px;flex-wrap:wrap">
      ${[['today', 'Today'], ['week', 'Last 7 days'], ['month', 'Last 30 days']].map(([k, l]) => `<button class="${k === win ? 'go' : 'ghost'}" data-win="${k}">${l}</button>`).join('')}
      <span class="muted" style="margin-left:8px">${R.agencies.length} agencies · ${sum('girls')} girls added · ${sum('cvs')} CVs · ${sum('robot_runs')} robot runs · ${sum('wa_sends')} WhatsApp sends</span></div>
    ${R.storage_ready ? '' : '<p class="muted" style="font-size:12px">Storage per agency: run adal-admin/supabase/keep-storage-use.sql once in Supabase.</p>'}
    <table><tr><th>Agency</th><th>PCs · version · last seen</th><th>Last backup</th><th>Girls added</th><th>CVs made</th><th>Robot runs</th><th>WhatsApp sends</th><th>Active staff</th><th>Storage</th>${M?.on ? '<th>Months given</th>' : ''}</tr>${rows}</table>
    <p class="muted" style="font-size:12px">Usage comes from each agency's PCs every 30 minutes; runs done / failed and active staff from the version with the daily summary.</p>`
  if (M?.missing) $('#table').insertAdjacentHTML('afterbegin', '<p class="muted" style="font-size:12px">Months given: run adal-admin/supabase/keep-months-given.sql once in Supabase.</p>')
  $('#table').querySelectorAll('[data-months]').forEach(b => b.onclick = () => monthsOf(R.agencies.find(a => a.id === b.dataset.months)))
  $('#table').querySelectorAll('[data-win]').forEach(b => b.onclick = () => { window.__controlWin = b.dataset.win; controlView() })
  reportBox()
}

// The daily Telegram report and the alerts (report.mjs): where they go, the last one, today's preview, send now.
async function reportBox() {
  let S
  try { S = await api('/api/report') } catch { return }
  if (tab !== 'control') return
  const box = document.createElement('details'); box.className = 'box2'; box.style.margin = '14px 0'
  const state = !S.bot ? 'adal-admin/.env needs TELEGRAM_BOT_TOKEN' : !S.chat ? 'no chat chosen yet' : `to your chat${S.last_daily ? ` · last daily ${ago(S.last_daily)} ago` : ''}`
  box.innerHTML = `<summary><b>Telegram report</b> <span class="${S.error ? 'bad' : 'muted'}">· ${esc(S.error ? 'last try: ' + S.error : state)} · daily at ${S.hour}:00${S.daily ? '' : ' (off)'} · alerts ${S.alerts ? 'on' : 'off'}</span></summary>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${S.bot && !S.chat_from_env ? '<button class="ghost" data-r="find">Find my chat</button>' : ''}${S.bot && S.chat ? '<button class="go" data-r="send">Send today\'s report now</button>' : ''}</div>
    ${!S.chat && S.bot ? '<p class="muted" style="font-size:12px">Send /start to the backups\' bot from your Telegram, then press Find my chat.</p>' : ''}
    <pre style="white-space:pre-wrap;font-size:12px;background:var(--mine);padding:8px;border-radius:8px">${esc(S.preview)}</pre>`
  $('#table').prepend(box)
  const r = (k) => box.querySelector(`[data-r="${k}"]`)
  if (r('send')) r('send').onclick = async () => { try { await api('/api/report/send-now', {}); toast('Sent to your Telegram') } catch (e) { tell('Not sent', e.message) } }
  if (r('find')) r('find').onclick = async () => {
    try {
      const { chats } = await api('/api/report/find-chat', {})
      if (!chats.length) return tell('No chat yet', 'Send /start to the bot from your Telegram first, then press Find my chat again.')
      const pick = await ask({ title: 'Which chat gets the report?', text: chats.map((c, i) => `${i + 1}. ${c.name}`).join('\n') + '\nType its number:', input: '1', ok: 'Use it' })
      const c = chats[Number(pick) - 1]; if (!c) return
      await api('/api/report/chat', { chat: c.id }); toast('Chosen — a test message was sent'); controlView()
    } catch (e) { tell('Not done', e.message) }
  }
}

// One agency's months: the history, and months given by hand (the record only).
async function monthsOf(a) {
  if (!a) return
  let H
  try { H = await api(`/api/months?agency=${encodeURIComponent(a.id)}&pc=${encodeURIComponent(a.pc_number || '')}`) } catch (e) { return tell('Not loaded', e.message) }
  const list = (H.rows || []).map(r => `${new Date(r.given_at).toLocaleDateString()} · ${r.months} months${r.days ? ` (${r.days} days)` : ''} · ${r.source}${r.note ? ' · ' + r.note : ''}`).join('\n') || 'No months given yet.'
  const m = await ask({ title: `${a.name}: months given`, text: `${list}\n\nRecord months given by hand? (Only the record: the time itself is given in Plans or by the clock.) Type the months, e.g. 6, or Cancel:`, input: '', ok: 'Next' })
  if (!m) return
  const note = await ask({ title: `${a.name}: ${m} months`, text: 'A note (paid, by whom, receipt …):', input: '', ok: 'Record' })
  if (note === null) return
  try { await api('/api/months/add', { agency: a.id, pc: a.pc_number, months: Number(m), note }); toast('Recorded'); controlView() } catch (e) { tell('Not recorded', e.message) }
}
