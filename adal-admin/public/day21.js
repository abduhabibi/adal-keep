// Every day, the agencies past their days (day21.mjs): a banner over the page and the list; "Paid / OK"
// counts that agency again from today (182 days, or the days typed). It only tells: it locks nothing.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const when = (t) => { const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }
  let open = false, last = null
  async function load() {
    let d
    try { d = await (await fetch('/api/day21', { credentials: 'same-origin' })).json() } catch { return }
    last = d
    draw()
  }
  function draw() {
    let box = document.getElementById('day21')
    const due = last?.on ? last.due || [] : []
    if (!due.length) { box?.remove(); return }
    if (!box) { box = document.createElement('div'); box.id = 'day21'; const main = document.querySelector('main'); main.insertBefore(box, main.querySelector('#thread')) }
    box.style.cssText = 'margin:8px 12px;padding:10px 14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:14px'
    box.innerHTML = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b data-day21-banner>⏰ ${due.length} ${due.length === 1 ? 'agency is' : 'agencies are'} past their days (today ${esc(last.today)})</b>
      <button type="button" data-day21-toggle style="border:1px solid #b45309;border-radius:8px;background:transparent;color:inherit;padding:2px 10px;cursor:pointer">${open ? 'Hide' : 'Show'} the list</button></div>
      ${open ? `<table style="margin-top:8px;width:100%;border-collapse:collapse" data-day21-list>${due.map(a => `<tr style="border-top:1px solid #fcd34d">
        <td style="padding:4px 6px"><b>${esc(a.name)}</b><br><span style="font-size:12px">PC ${esc(a.pc_number || '—')}</span></td>
        <td style="padding:4px 6px" data-day21-days>${a.days} days${a.mark ? ` since marked paid (${a.limit})` : ' since its first PC started'}</td>
        <td style="padding:4px 6px;font-size:12px">Last PC beat: ${esc(when(a.last_beat))}</td>
        <td style="padding:4px 6px;text-align:right"><button type="button" data-day21-mark="${esc(a.key)}" style="border:0;border-radius:8px;background:#047857;color:#fff;padding:4px 10px;cursor:pointer">Paid / OK</button></td></tr>`).join('')}</table>` : ''}`
    box.querySelector('[data-day21-toggle]').onclick = () => { open = !open; draw() }
    for (const b of box.querySelectorAll('[data-day21-mark]')) b.onclick = async () => {
      // The panel's own question (index.html ask): the browser's prompt() can be switched off and then says nothing —
      // "Paid / OK" did nothing at all (final-day review, 2026-12-02). Off: localStorage 'adm:day21-native' = 1.
      const own = typeof window.ask === 'function' && (() => { try { return localStorage.getItem('adm:day21-native') !== '1' } catch { return true } })()
      const a = due.find(x => String(x.key) === b.dataset.day21Mark)
      const days = own ? await window.ask({ title: `${a?.name || 'Agency'}: paid / OK?`, text: 'Count again from today for how many days?', input: '182', ok: 'Save' }) : prompt('Paid / OK. Count again from today for how many days?', '182')
      if (days == null || days === false) return
      if (!(Number(days) > 0)) { own && typeof tell === 'function' ? tell('Not saved', 'Type a number of days, e.g. 182.') : alert('Type a number of days'); return }
      const r = await fetch('/api/day21/mark', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pc: b.dataset.day21Mark, days: Number(days) }) })
      if (!r.ok) { const why = (await r.json().catch(() => ({}))).error || 'Could not save'; own && typeof tell === 'function' ? tell('Not saved', why) : alert(why); return }
      load()
    }
  }
  document.addEventListener('DOMContentLoaded', load)
  setInterval(load, 60 * 60 * 1000)   // a new day's list without reloading
})()
