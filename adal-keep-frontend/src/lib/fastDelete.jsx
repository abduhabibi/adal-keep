/**
 * Delete at once (the owner, 2026-12-01): a document or a girl is gone from the screen the moment it is deleted; the
 * PC does it behind (to its Trash, as before), and the toast has Undo for 3 s (backend routes/undoDelete.js: only the
 * device that deleted it, within 2 minutes). Not taken by the PC: it comes back, with the reason.
 * Off: ADAL_FAST_DELETE=0 on the PC (asked once a window, remembered on this device), or ?adal_off=fastdelete.
 */
import toast from 'react-hot-toast'
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-fast-delete'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/fast-delete').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => { on = false })   // (an older PC: no Undo there — the pages ask "Delete?" and wait, as before)
export const fastDeleteOn = () => on && !off('fastdelete')

const undoBtn = (label, onClick) => (
  <button type="button" className="rounded-md bg-slate-800 px-2 py-1 text-xs font-semibold text-white" onClick={onClick}>{label}</button>
)

/**
 * gone(): take it off the screen now. back(): put it back (not deleted, or undone). after(): what to refresh once the
 * PC has done it (optional). Returns at once.
 */
export function deleteNow({ url, what, gone, back, after = () => {}, id = url }) {
  gone()
  let undone = false
  const job = api.delete(url)
  job.then(r => { if (!undone) after(r) }).catch(e => {
    back()
    toast.error(`${what}: not deleted — ${e.response?.data?.error || 'the PC did not take it'}`, { id: `del-${id}` })
  })
  toast(t => (
    <span className="flex items-center gap-3 text-sm">
      <span>{what} deleted</span>
      {undoBtn('Undo', async () => {
        toast.dismiss(t.id)
        undone = true
        try {
          const r = await job   // (the PC still at it: Undo waits for it)
          const trash = r.data?.trash_id
          if (trash) await api.post(`/undo-delete/${trash}`)
          back()
          toast.success(`${what} is back`, { id: `del-${id}` })
        } catch (e) { toast.error(e.response?.data?.error || `${what}: could not undo — it is in the Trash`, { id: `del-${id}` }) }
      })}
    </span>
  ), { duration: 3000, id: `del-${id}` })
}

/** Files just added: Undo (3 s) deletes them again (to the Trash). */
export function undoAdded({ files, what, after }) {
  const ids = (files || []).map(f => f?.id).filter(Boolean)
  if (!ids.length || !fastDeleteOn()) return false
  toast(t => (
    <span className="flex items-center gap-3 text-sm">
      <span>{what}</span>
      {undoBtn('Undo', async () => {
        toast.dismiss(t.id)
        try { for (const id of ids) await api.delete(`/files/${id}`); after?.(); toast.success('Taken out again') }
        catch (e) { toast.error(e.response?.data?.error || 'Could not take it out') }
      })}
    </span>
  ), { duration: 3000 })
  return true
}
