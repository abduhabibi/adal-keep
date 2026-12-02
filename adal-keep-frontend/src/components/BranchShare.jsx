/**
 * Branches linked with one password, a profile shared with one click (backend: services/branchShare.js).
 *   BranchesCard         Settings → Agency: make a link password / type the other branch's / the linked ones.
 *   ShareToBranchButton  her profile page, or the Profiles list's selection: sends all of each (text, documents, photos
 *                        as they are) to the linked branches picked.
 *   SentToBranches       "Sent to <branch>" on her page.
 * Off: localStorage 'adal-off' holding "branchshare" (or ?adal_off=branchshare) — neither shows; ADAL_BRANCH_SHARE=0 on
 * the PC turns the whole part off.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'
import Button from './shared/Button'
import Modal from './shared/Modal'
import { off } from '../lib/offSwitch'
import { useCan } from '../lib/staffPerms'

export const branchShareOn = () => !off('branchshare') && !window.__ADAL_CLOUD && import.meta.env.VITE_DEMO !== '1'
const err = (e) => e?.response?.data?.error || e.message

let kept = null   // (the linked branches, asked once per window: the profile page's button)
const loadLinks = () => (kept ||= api.get('/branch-share').then(r => r.data).catch(e => { kept = null; throw e }))

export function BranchesCard() {
  const [s, setS] = useState(null)
  const [code, setCode] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState('')
  const canLink = useCan('change_settings')
  const load = () => { kept = null; return loadLinks().then(setS).catch(e => setS({ error: err(e), links: [] })) }
  useEffect(() => { if (branchShareOn()) load() }, [])
  if (!branchShareOn() || !s) return null

  const make = async () => {
    setBusy('make')
    try { setCode((await api.post('/branch-share/code')).data.code) } catch (e) { toast.error(err(e)) }
    setBusy('')
  }
  const join = async () => {
    setBusy('join')
    try {
      const r = (await api.post('/branch-share/join', { code: typed })).data
      toast.success(`Linked with ${r.name || 'the other branch'}`)
      setTyped(''); load()
    } catch (e) { toast.error(err(e)) }
    setBusy('')
  }
  const cut = async (l) => {
    if (!confirm(`Unlink ${l.name || 'this branch'}? Nothing more is shared either way (what was shared stays).`)) return
    try { await api.post('/branch-share/unlink', { other: l.id }); load() } catch (e) { toast.error(err(e)) }
  }

  return (
    <Card>
      <h3 className="text-base font-semibold">Branches</h3>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Link another branch with one password, then share a profile with one click (her page → <b>Share to branch</b>): text, documents and photos arrive complete.</p>
      {s.error && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{s.error}</p>}
      {!!s.links?.length && (
        <ul className="mt-3 divide-y rounded-xl border dark:divide-slate-700 dark:border-slate-700">
          {s.links.map(l => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>🔗 <b>{l.name || 'A branch'}</b>{!l.ready && <span className="ml-2 text-amber-600">finishing…</span>}</span>
              {canLink && <Button size="sm" variant="ghost" onClick={() => cut(l)}>Unlink</Button>}
            </li>
          ))}
        </ul>
      )}
      {s.channel === false && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">To share profiles, set this agency's Telegram channel first (Portals → Telegram).</p>}
      {canLink && !s.error && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border p-3 dark:border-slate-700">
            <div className="text-sm font-medium">Give a password</div>
            {code
              ? <><div className="mt-2 select-all font-mono text-lg font-bold tracking-wider" translate="no">{code}</div>
                <p className="mt-1 text-xs text-slate-500">Tell it to the other branch (a day, once). They type it under “Type a password”.</p></>
              : <Button className="mt-2" size="sm" variant="secondary" isLoading={busy === 'make'} onClick={make}>Make a link password</Button>}
          </div>
          <div className="rounded-xl border p-3 dark:border-slate-700">
            <div className="text-sm font-medium">Type a password</div>
            <div className="mt-2 flex gap-2">
              <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="LINK-…" aria-label="The other branch's link password" translate="no"
                className="min-w-0 flex-1 rounded-lg border px-2 py-1.5 font-mono text-sm uppercase dark:border-slate-600 dark:bg-slate-800" />
              <Button size="sm" isLoading={busy === 'join'} disabled={typed.replace(/[^a-z0-9]/gi, '').length < 16} onClick={join}>Link</Button>
            </div>
          </div>
        </div>
      )}
      {!!s.took?.length && <p className="mt-3 text-xs text-slate-500">Came lately: {s.took.slice(0, 5).map(t => `${t.name} (${t.from || 'a branch'})`).join(', ')}</p>}
    </Card>
  )
}

/**
 * Her profile, or several picked on the Profiles list, to one or more linked branches: pick the branches, Send. Each
 * one goes as a single Share does (one after another, in the background); "Sent to <branch>" shows on her page.
 */
export function ShareToBranchButton({ profileId, ids, className = '', label }) {
  const list = ids?.length ? ids.map(Number) : [Number(profileId)]
  const [links, setLinks] = useState([])
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const can = useCan('export_backup')
  useEffect(() => { if (branchShareOn()) loadLinks().then(s => setLinks((s.links || []).filter(l => l.ready))).catch(() => {}) }, [])
  if (!branchShareOn() || !can || !links.length) return null

  const names = (set) => links.filter(l => set.has(l.id)).map(l => l.name || 'a branch').join(', ')
  const send = async () => {
    setBusy(true)
    const t = toast.loading(`Sending ${list.length === 1 ? 'her' : `${list.length} profiles`} to ${names(to)}…`)
    try {
      await api.post('/branch-share/send-many', { profileIds: list, to: [...to] })
      setOpen(false)
      for (;;) {
        await new Promise(r => setTimeout(r, 2000))
        const j = (await api.get('/branch-share/send-many')).data
        if (j.running) { toast.loading(`Sending to ${names(to)}… ${j.done} of ${j.total}`, { id: t }); continue }
        if (j.errors?.length) toast.error(`${j.sent.length} sent, ${j.errors.length} not: ${j.errors[0].error}`, { id: t, duration: 10000 })
        else toast.success(`Sent to ${names(to)}: ${list.length === 1 ? 'it arrives' : `${list.length} profiles arrive`} there within a few minutes.`, { id: t, duration: 8000 })
        window.dispatchEvent(new Event('adal-branch-sent'))
        break
      }
    } catch (e) { toast.error(err(e), { id: t }) }
    setBusy(false)
  }
  const pick = () => { setTo(new Set(links.length === 1 ? [links[0].id] : [])); setOpen(true) }
  return <>
    <Button variant="secondary" className={className} isLoading={busy} onClick={pick} title="Send to a linked branch">{label || <>🔗<span className="hidden 2xl:inline"> Send to branch</span></>}</Button>
    <Modal isOpen={open} onClose={() => setOpen(false)} title={list.length === 1 ? 'Send to branch' : `Send ${list.length} profiles to branch`} size="sm">
      <p className="text-sm text-slate-500 dark:text-slate-400">The whole profile{list.length === 1 ? '' : 's'}: text, documents and photos.</p>
      <div className="mt-3 space-y-1">
        {links.map(l => (
          <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800">
            <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={to.has(l.id)}
              onChange={() => setTo(s => { const n = new Set(s); n.has(l.id) ? n.delete(l.id) : n.add(l.id); return n })} />
            <span className="text-sm">🔗 {l.name || 'A branch'}</span>
          </label>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
        <Button disabled={!to.size} onClick={send}>Send</Button>
      </div>
    </Modal>
  </>
}

/** "Sent to <branch>" on her page. */
export function SentToBranches({ profileId }) {
  const [sent, setSent] = useState([])
  useEffect(() => {
    if (!branchShareOn()) return
    const load = () => api.get(`/branch-share/sent/${profileId}`).then(r => setSent(r.data || [])).catch(() => {})
    load(); window.addEventListener('adal-branch-sent', load)
    return () => window.removeEventListener('adal-branch-sent', load)
  }, [profileId])
  if (!branchShareOn() || !sent.length) return null
  return <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">🔗 {sent.map(x => `Sent to ${x.name || 'a branch'} · ${new Date(x.at).toLocaleDateString()}`).join(' · ')}</p>
}
