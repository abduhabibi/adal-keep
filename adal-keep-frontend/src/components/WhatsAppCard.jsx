/**
 * Settings → WhatsApp: sign in by scanning the QR code (like web.whatsapp.com),
 * then the agents in Saudi Arabia that get CVs — each with its CV template(s)
 * and its office name on Musaned (so the one who chose her keeps the CV).
 */
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { wa } from '../lib/whatsapp'
import Card from './shared/Card'
import Button from './shared/Button'
import WhatsAppLinkSteps from './WhatsAppLinkSteps'
import WhatsAppNumberBox from './WhatsAppNumberBox'
import { w, Say, Info } from '../lib/shortWords'

const field = 'w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm'
const err = (e) => e?.response?.data?.error || e.message
const EMPTY = { name: '', chat_id: '', number: '', musaned_office: '', template_ids: [] }

/**
 * An agent in three taps: its CV template(s) → "Link with WhatsApp" (pick the
 * chat) → its name (the chat's name, change it if you like) → Save. Its office
 * on Musaned is the template's name (the templates are named after the Saudi
 * offices), so the CVs it chose are taken back from the others by themselves.
 */
function AgentForm({ initial, templates, chats, onDone, onCancel }) {
  const [a, setA] = useState({ ...EMPTY, ...initial })
  const [q, setQ] = useState('')
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const shown = (chats || []).filter(c => !q || c.name.toLowerCase().includes(q.toLowerCase())).slice(0, 40)
  const toggle = (id) => setA(x => ({ ...x, template_ids: x.template_ids.includes(id) ? x.template_ids.filter(t => t !== id) : [...x.template_ids, id] }))
  const office = a.musaned_office || templates.find(t => t.id === a.template_ids[0])?.name || ''
  const save = async () => {
    setBusy(true)
    try {
      const body = { name: a.name.trim(), musaned_office: office, template_ids: a.template_ids, ...(a.chat_id ? { chat_id: a.chat_id } : { number: a.number }) }
      if (initial?.id) await wa.patch(`/whatsapp/agents/${initial.id}`, body)
      else await wa.post('/whatsapp/agents', body)
      toast.success('Agent saved'); onDone()
    } catch (e) { toast.error(err(e)) }
    setBusy(false)
  }
  const chatName = (chats || []).find(c => c.id === a.chat_id)?.name
  const linked = !!(a.chat_id || a.number.trim())
  const step = (n, done, text) => (
    <p className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
      <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${done ? 'bg-teal-600 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200'}`}>{done ? '✓' : n}</span>{text}
    </p>
  )
  return (
    <div className="space-y-4 rounded-xl border border-teal-200 bg-teal-50/40 p-3 dark:border-teal-800 dark:bg-teal-900/10">
      <div>
        {step(1, a.template_ids.length > 0, w('CV template', 'Click its CV template'))}
        <div className="flex flex-wrap gap-1.5">
          {templates.map(t => (
            <button key={t.id} type="button" onClick={() => toggle(t.id)}
              className={`rounded-full border px-2.5 py-1 text-xs ${a.template_ids.includes(t.id) ? 'border-teal-500 bg-teal-600 text-white' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800'}`}>
              {t.name}
            </button>
          ))}
        </div>
      </div>
      <div>
        {step(2, linked, w('WhatsApp chat', 'Link it with WhatsApp'))}
        {linked && !picking ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full bg-teal-100 px-2.5 py-1 text-xs font-semibold text-teal-800 dark:bg-teal-900/30 dark:text-teal-300">💬 {chatName || a.number || a.chat_id}</span>
            <button type="button" onClick={() => setPicking(true)} className="text-xs text-teal-700 underline dark:text-teal-400">change</button>
          </div>
        ) : picking ? (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
            <input autoFocus className={field} placeholder={w('Search chats…', 'Search your WhatsApp chats…')} value={q} onChange={e => setQ(e.target.value)} />
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {chats === null && <p className="p-2 text-xs text-slate-400">{w('Loading…', 'Loading your chats…')}</p>}
              {shown.map(c => (
                <button key={c.id} type="button" onClick={() => { setA(x => ({ ...x, chat_id: c.id, number: '', name: x.name || c.name })); setPicking(false); setQ('') }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-teal-50 dark:hover:bg-teal-900/20">
                  <span>{c.group ? '👥' : '👤'}</span><span className="truncate">{c.name}</span>
                </button>
              ))}
              {chats && !chats.length && <p className="p-2 text-xs text-slate-500">{w('Chats still loading…', 'Your chats are still loading — they show here by themselves, or type the number below.')}</p>}
              {chats?.length > 0 && !shown.length && <p className="p-2 text-xs text-slate-500">No chat with that name</p>}
            </div>
            <input className={field} placeholder={w('…or a number', '…or type a number (966…)')} value={a.number}
              onChange={e => setA({ ...a, number: e.target.value, chat_id: '' })} onBlur={() => a.number.trim() && setPicking(false)} />
          </div>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>💬 Link with WhatsApp</Button>
        )}
      </div>
      <div>
        {step(3, !!a.name.trim(), w('Name', 'Name it'))}
        <input className={field} placeholder={chatName || w('', 'e.g. Al-Riyadh office')} value={a.name} onChange={e => setA({ ...a, name: e.target.value })} />
        {office && <p className="mt-1 text-[11px] text-slate-500">Musaned office: {office}{w('', ' (from the template)')}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button size="sm" disabled={busy || !a.name.trim() || !linked || !a.template_ids.length} onClick={save}>{busy ? 'Saving…' : 'Save agent'}</Button>
      </div>
    </div>
  )
}

export default function WhatsAppCard() {
  const [s, setS] = useState(null)
  const [agents, setAgents] = useState([])
  const [templates, setTemplates] = useState([])
  const [chats, setChats] = useState(null)
  const [edit, setEdit] = useState(null) // {} new · agent
  const [phone, setPhone] = useState('')
  const [ask, setAsk] = useState(false)        // the number box is open
  const [copied, setCopied] = useState('')

  // Not answering (the server restarting): the card stays and asks again.
  const load = () => wa.get('/whatsapp').then(r => setS(r.data)).catch(e => e.response ? setS(false) : setTimeout(load, 3000))
  // Not linked: the PC opens WhatsApp's page now, so "Integrate" gets its code in a second or two.
  const prepared = useRef(false)
  useEffect(() => { if (s && s.status !== 'ready' && !prepared.current) { prepared.current = true; wa.post('/whatsapp/prepare').catch(() => {}) } }, [s?.status])
  const loadAgents = () => wa.get('/whatsapp/agents').then(r => setAgents(r.data)).catch(() => {})
  useEffect(() => {
    load(); loadAgents()
    api.get('/cv/templates').then(r => setTemplates((r.data || []).filter(t => t.is_active !== 0))).catch(() => {})
  }, [])
  // While it starts / shows the QR, look every second (WhatsApp changes its QR every ~20 s).
  useEffect(() => {
    if (!s || !['starting', 'qr', 'code', 'signing-in', 'web'].includes(s.status)) return
    const t = setInterval(load, s.status === 'web' ? 3000 : 1000)
    return () => clearInterval(t)
  }, [s?.status])
  useEffect(() => {
    if (s?.status === 'code' && s.code && copied !== s.code) { try { navigator.clipboard?.writeText(String(s.code).replace(/-/g, '')).then(() => setCopied(s.code)).catch(() => {}) } catch {} }
  }, [s?.status, s?.code])
  // Right after connecting WhatsApp is still bringing its chats: keep asking until they are there.
  useEffect(() => {
    if (s?.status !== 'ready' || !edit || chats?.length) return
    const load = () => wa.get('/whatsapp/chats').then(r => setChats(r.data)).catch(() => setChats(c => c || []))
    load()
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [s?.status, edit, chats?.length])

  if (s === false || s === null) return null
  // WhatsApp's own page in a window of its own: scan its QR there; Adal Keep connects when it shows the chats.
  const openWeb = async () => { try { setS((await wa.post('/whatsapp/open-web')).data); toast.success(w('Scan the QR on the PC', 'WhatsApp is open on the PC — scan its QR there'), { duration: 7000 }) } catch (e) { toast.error(err(e)) } }
  const connect = async (withPhone, number = phone) => { try { setS((await wa.post('/whatsapp/connect', withPhone ? { phone: number } : {})).data) } catch (e) { toast.error(err(e)) } }
  // "Integrate with WhatsApp": the number linked before (or the one just typed) gets WhatsApp's notification.
  const remembered = () => { try { return localStorage.getItem('adal-wa-number') || '' } catch { return '' } }
  const number = String(s.last_number || remembered() || '').replace(/\D/g, '')
  const busyNow = s.status === 'starting' || s.status === 'signing-in'
  const start = async (typed, given) => {
    const n = String(given || (typed ? phone : number)).replace(/\D/g, '')
    if (n.length < 9) { setAsk(true); return }
    try { localStorage.setItem('adal-wa-number', n) } catch {}
    setAsk(false)
    await connect(true, n)
  }
  const copy = (code) => { try { navigator.clipboard?.writeText(String(code).replace(/-/g, '')); setCopied(code) } catch {} }
  const logout = async () => { if (!confirm('Sign your WhatsApp out of Adal Keep?')) return; try { setS((await wa.post('/whatsapp/logout')).data) } catch (e) { toast.error(err(e)) } }
  const remove = async (a) => { if (!confirm(`Remove ${a.name}?`)) return; await wa.delete(`/whatsapp/agents/${a.id}`); loadAgents() }
  const tname = (id) => templates.find(t => t.id === id)?.name || `#${id}`
  const active = agents.filter(a => a.active)

  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2" translate="no">WhatsApp</h2>

      {s.status === 'ready' ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-900/20 dark:text-teal-300">
          <span>{w('✓ Connected', '✓ WhatsApp is integrated')}{s.me?.name ? ` — ${s.me.name}` : ''}{s.me?.number ? ` · +${s.me.number}` : ''}{s.timing?.ready_s != null ? ` · linked in ${s.timing.linked_s}s` : ''}</span>
          <button type="button" onClick={logout} className="text-xs underline">Sign out</button>
        </div>
      ) : s.status === 'code' ? (
        // The code WhatsApp asks for: already copied — tap WhatsApp's notification on the phone and paste.
        <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50/50 p-4 dark:border-teal-800 dark:bg-teal-900/10">
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-xl bg-slate-900 px-5 py-3 font-mono text-3xl font-bold tracking-[0.2em] text-white" translate="no">{s.code}</div>
            <Button size="sm" variant="secondary" onClick={() => copy(s.code)}>{copied === s.code ? '✓ Copied' : 'Copy'}</Button>
            {window.__ADAL_CLOUD && <a href="whatsapp://" className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">Open WhatsApp</a>}
          </div>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
            <li>{w(<>Tap WhatsApp's notification on your phone</>, <>WhatsApp on your phone shows <b>“Enter code to link new device”</b> — tap it and tap <b>Allow</b> / <b>Confirm</b></>)}</li>
            <li>{w('Paste this code', "Paste (or type) this code. That's all — Adal Keep finishes by itself.")}</li>
          </ol>
          <p className="mt-2 text-xs text-slate-500">{w(<>No notification?<Info>WhatsApp → ⋮ → Linked devices → Link a device → <b>Link with phone number instead</b></Info></>, <>No notification? WhatsApp → ⋮ → Linked devices → Link a device → <b>Link with phone number instead</b>.</>)} <button type="button" className="underline" onClick={() => start(true)}>New code</button> · <button type="button" className="underline" onClick={() => setAsk(true)}>Another number</button></p>
          <WhatsAppLinkSteps s={s} onState={setS} />
        </div>
      ) : s.status === 'qr' ? (
        <div className="mb-4 flex flex-col items-center gap-4 rounded-xl border border-slate-200 p-4 sm:flex-row dark:border-slate-700">
          {s.qr ? <img src={s.qr} alt="WhatsApp QR code" className="h-56 w-56 rounded-lg bg-white p-2" /> : <div className="h-56 w-56 animate-pulse rounded-lg bg-slate-100" />}
          <div className="space-y-2 text-sm">
            <ol className="list-decimal space-y-1 pl-5">
              <li>{w('Open WhatsApp', 'Open WhatsApp on your phone')}</li>
              <li>{w(<><b>⋮</b> → <b>Linked devices</b> → <b>Link a device</b></>, <>Tap <b>⋮</b> (or Settings) → <b>Linked devices</b> → <b>Link a device</b></>)}</li>
              <li>{w('Scan this code', 'Point the phone at this code')}</li>
            </ol>
            <Button size="sm" onClick={() => setAsk(true)}>{w('📱 Use phone number', '📱 Use my phone number instead')}</Button>
          </div>
        </div>
      ) : s.status === 'web' ? (
        <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-sm dark:border-teal-800 dark:bg-teal-900/10">
          <p className="font-semibold">🌐 WhatsApp is open in {s.where || 'a window on this PC'}</p>
          <Say className="mt-1 text-slate-600 dark:text-slate-300">Scan the QR there with your phone (Linked devices → Link a device). When your chats show, Adal Keep closes the tab and connects by itself.</Say>
          <p className="mt-2 flex items-center gap-2 text-xs text-slate-500"><span className="h-2 w-2 animate-ping rounded-full bg-teal-500" /> {w('Waiting…', 'Waiting for you to sign in…')}</p>
        </div>
      ) : (
        // One button. The number linked before is used again (one click);
        // the first time it is asked once.
        <div className="mb-4 space-y-2">
          <Button onClick={() => start(false)} disabled={busyNow}>
            {s.status === 'starting' ? 'Asking WhatsApp…' : s.status === 'signing-in' ? 'Signing in…' : '💬 Integrate with WhatsApp'}
          </Button>
          {number && !ask && <p className="text-xs text-slate-500">With +{number} · <button type="button" className="underline" onClick={() => setAsk(true)}>another number</button></p>}
          <p className="text-xs text-slate-500">
            {w(null, 'WhatsApp sends you a notification: tap it and paste the code (already copied). It stays connected.')}
            {!window.__ADAL_CLOUD && <>{w('', ' Or')} <button type="button" className="underline" onClick={() => connect(false)}>{w('QR code', 'show a QR')}</button> · <button type="button" className="underline" onClick={openWeb}>web.whatsapp.com</button></>}
          </p>
          {s.error && s.status !== 'failed' && <p className="text-sm text-red-600">{s.error}</p>}
          <WhatsAppLinkSteps s={s} onState={setS} onAgain={() => start(!number)} />
        </div>
      )}
      {ask && !['ready', 'web'].includes(s.status) && (
        <div className="-mt-2 mb-4 flex flex-wrap items-start gap-2">
          <WhatsAppNumberBox autoFocus className="w-full max-w-xs" off={s.number_box === false} value={phone} onChange={setPhone} onDone={(n) => { setPhone(n); start(true, n) }} />
          <Button size="sm" className="mt-2" onClick={() => start(true)} disabled={phone.replace(/\D/g, '').length < 9}>Send me the code</Button>
        </div>
      )}
      {s.others?.length > 0 && (
        <p className="-mt-2 mb-4 text-xs text-slate-500">{w('Also connected: ', 'Also connected on this agency: ')}{s.others.map(o => o.me?.name || o.me?.number || o.key).join(' · ')}</p>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold">Your agents ({active.length}{s.agent_limit ? ` of ${s.agent_limit}` : ''})</p>
          {!edit && <Button size="sm" variant="secondary" onClick={() => setEdit({})} disabled={s.status !== 'ready' || (s.agent_limit && active.length >= s.agent_limit)} title={s.status !== 'ready' ? 'Connect WhatsApp first' : s.agent_limit && active.length >= s.agent_limit ? w('Plan full: ask Adal', 'Your plan is full: ask Adal for more agents') : ''}>＋ Add agent</Button>}
        </div>
        {edit && !edit.id && <AgentForm initial={null} templates={templates} chats={chats} onDone={() => { setEdit(null); loadAgents() }} onCancel={() => setEdit(null)} />}
        {active.map(a => edit?.id === a.id
          ? <AgentForm key={a.id} initial={a} templates={templates} chats={chats} onDone={() => { setEdit(null); loadAgents() }} onCancel={() => setEdit(null)} />
          : (
            <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
              <span className="font-semibold">{a.name}</span>
              {a.musaned_office && <span className="text-xs text-slate-500">Musaned: {a.musaned_office}</span>}
              <span className="flex flex-wrap gap-1">{a.template_ids.map(id => <span key={id} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{tname(id)}</span>)}</span>
              <span className="ml-auto text-xs text-slate-500">{a.counts?.sent || 0} out · {a.counts?.chosen_here || 0} chosen</span>
              <button type="button" className="text-xs text-teal-700 underline" onClick={() => setEdit(a)}>Edit</button>
              <button type="button" className="text-xs text-red-600 underline" onClick={() => remove(a)}>Remove</button>
            </div>
          ))}
        {!active.length && !edit && <p className="text-sm text-slate-500">No agents yet.</p>}
      </div>
    </Card>
  )
}
