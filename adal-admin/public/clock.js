// "Open until" per agency (clock.mjs): the date, +1 / +3 / +6 / +12 months, a date, never ends, never lock — and the
// 5-digit code of each choice, changing every 30 s, to read out on the phone (it opens the agency's PCs with no internet).
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const day = (t) => (t == null ? 'never ends' : new Date(t).toLocaleDateString([], { dateStyle: 'medium' }))
  const CH = [['m1', '+1 month'], ['m3', '+3 months'], ['m6', '+6 months'], ['m12', '+12 months'], ['never', 'never ends']]
  let open = false, last = null, timer = null
  async function load() {
    try { last = await (await fetch('/api/clock/list', { credentials: 'same-origin' })).json() } catch { return }
    draw()
  }
  async function set(body) {
    const r = await fetch('/api/clock/set', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { typeof tell === 'function' ? tell('Not saved', j.error || 'Could not save') : alert(j.error || 'Could not save'); return }
    load()
  }
  function draw() {
    let box = document.getElementById('clock-box')
    if (!box) { box = document.createElement('div'); box.id = 'clock-box'; const main = document.querySelector('main'); if (!main) return; main.insertBefore(box, main.querySelector('#thread')) }
    box.style.cssText = 'margin:8px 12px;padding:10px 14px;border-radius:12px;background:#e0f2fe;color:#0c4a6e;font-size:14px'
    const list = last?.agencies || []
    box.innerHTML = `<div style="display:flex;gap:10px;align-items:center"><b>🕒 Open until</b>
      <button type="button" data-clock-toggle style="border:1px solid #0369a1;border-radius:8px;background:transparent;color:inherit;padding:2px 10px;cursor:pointer">${open ? 'Hide' : 'Show'} the agencies and codes</button></div>
      ${open ? `<table style="margin-top:8px;width:100%;border-collapse:collapse" data-clock-list>${list.map(a => {
        const c = a.clock
        return `<tr style="border-top:1px solid #bae6fd;vertical-align:top">
        <td style="padding:6px"><b>${esc(a.name)}</b><br><span style="font-size:12px">PC ${esc(a.pc)}</span></td>
        <td style="padding:6px" data-clock-until="${esc(a.pc)}">${a.error ? `<span style="color:#b91c1c">${esc(a.error)}</span>` : c ? `${c.never_lock ? '<b>never lock</b>' : `open until <b>${esc(day(c.until))}</b>`}` : '21-day start (no date set)'}</td>
        <td style="padding:6px;white-space:nowrap">${[1, 3, 6, 12].map(m => `<button type="button" data-clock-months="${m}" data-pc="${esc(a.pc)}" style="margin:1px;border:0;border-radius:6px;background:#0369a1;color:#fff;padding:3px 8px;cursor:pointer">+${m}</button>`).join('')}
          <button type="button" data-clock-date data-pc="${esc(a.pc)}" style="margin:1px;border:1px solid #0369a1;border-radius:6px;background:#fff;padding:3px 8px;cursor:pointer">date…</button>
          <button type="button" data-clock-never data-pc="${esc(a.pc)}" style="margin:1px;border:1px solid #0369a1;border-radius:6px;background:#fff;padding:3px 8px;cursor:pointer">never ends</button>
          <button type="button" data-clock-nolock="${c?.never_lock ? 0 : 1}" data-pc="${esc(a.pc)}" style="margin:1px;border:1px solid #0369a1;border-radius:6px;background:#fff;padding:3px 8px;cursor:pointer">${c?.never_lock ? 'lock again by date' : 'never lock'}</button></td>
        <td style="padding:6px;font-family:monospace;font-size:13px" data-clock-codes="${esc(a.pc)}">${c?.codes ? CH.map(([k, l]) => `${l}: <b>${esc(c.codes[k])}</b>`).join('<br>') + `<br><span style="font-family:sans-serif;font-size:11px">new codes in ${esc(c.left)} s</span>` : '<span style="font-family:sans-serif;font-size:12px">codes after the first date is set</span>'}</td></tr>`
      }).join('')}</table>` : ''}`
    box.querySelector('[data-clock-toggle]').onclick = () => { open = !open; clearInterval(timer); if (open) { load(); timer = setInterval(load, 10000) } else draw() }
    for (const b of box.querySelectorAll('[data-clock-months]')) b.onclick = () => set({ pc: b.dataset.pc, months: Number(b.dataset.clockMonths) })
    for (const b of box.querySelectorAll('[data-clock-never]')) b.onclick = () => set({ pc: b.dataset.pc, never: true })
    for (const b of box.querySelectorAll('[data-clock-nolock]')) b.onclick = () => set({ pc: b.dataset.pc, never_lock: b.dataset.clockNolock === '1' })
    for (const b of box.querySelectorAll('[data-clock-date]')) b.onclick = async () => {
      const v = typeof window.ask === 'function' ? await window.ask({ title: 'Open until which day?', text: 'YYYY-MM-DD', input: new Date(Date.now() + 182 * 864e5).toISOString().slice(0, 10), ok: 'Save' }) : prompt('Open until (YYYY-MM-DD)')
      if (v) set({ pc: b.dataset.pc, until: String(v) })
    }
  }
  document.addEventListener('DOMContentLoaded', () => { draw(); load() })
})()
