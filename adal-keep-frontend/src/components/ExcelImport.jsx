/**
 * Girls in bulk from Excel (the owner, 2026-12-03, #16): choose an .xlsx or .csv, see every line checked (what is
 * missing, the same passport already here or twice in the file) — nothing is saved — then "Add N girls" adds only
 * the fine new ones, and says which were left out and why. Off: ?adal_off=excel / ADAL_EXCEL=0.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { excelShown } from '../lib/excel'
import Icon from './shared/Icon'

const err = (e) => e?.response?.data?.error || e.message

export default function ExcelImport({ onDone }) {
  const [open, setOpen] = useState(false)
  const [prev, setPrev] = useState(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  if (!excelShown()) return null
  const close = () => { setOpen(false); setPrev(null); setResult(null) }
  const pick = async (file) => {
    if (!file) return
    setBusy(true); setPrev(null); setResult(null)
    try { setPrev((await api.post('/excel/import/preview', await file.arrayBuffer(), { headers: { 'Content-Type': 'application/octet-stream' } })).data) }
    catch (e) { toast.error(err(e)) } finally { setBusy(false) }
  }
  const add = async () => {
    setBusy(true)
    try {
      const { data } = await api.post('/excel/import/confirm', { rows: prev.rows.filter(r => r.ok) })
      setResult(data); setPrev(null)
      toast.success(`${data.added.length} added`)
      onDone?.()
    } catch (e) { toast.error(err(e)) } finally { setBusy(false) }
  }
  return (<>
    <button type="button" onClick={() => setOpen(true)} data-excel-import title="Add many girls from an Excel file"
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800">
      <Icon name="upload" size={16} />Import from Excel
    </button>
    {/* On the page's body: it stays open even when the menu that holds the button closes. */}
    {open && createPortal(
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-3" role="dialog" aria-modal="true" aria-label="Import from Excel" onClick={close}>
        <div className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-3 rounded-2xl bg-white p-4 shadow-2xl dark:bg-slate-900" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Import from Excel</h2>
            <button type="button" onClick={close} aria-label="Close" className="rounded px-2 text-slate-400 hover:text-slate-700">✕</button>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">The first line has the headings: Name and Passport (also Phone, Date of birth, Gender, Religion, Marital status, Labor ID, Broker). Nothing is saved until you press Add.</p>
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={e => pick(e.target.files?.[0])} data-excel-file aria-label="Excel file" className="text-sm" />
          {busy && <p className="text-sm text-slate-500">Reading…</p>}
          {prev && (<>
            <p className="text-sm"><b>{prev.ok}</b> ready to add · <b>{prev.left_out}</b> left out{prev.unknown?.length ? ` · not read: ${prev.unknown.join(', ')}` : ''}</p>
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left dark:bg-slate-800"><tr><th className="px-2 py-1">Line</th><th className="px-2 py-1">Name</th><th className="px-2 py-1">Passport</th><th className="px-2 py-1">Phone</th><th className="px-2 py-1">Check</th></tr></thead>
                <tbody>
                  {prev.rows.map(r => (
                    <tr key={r.n} className={r.ok ? '' : 'bg-amber-50 dark:bg-amber-900/20'} data-import-row={r.ok ? 'ok' : 'left'}>
                      <td className="px-2 py-1 text-slate-500">{r.n}</td><td className="px-2 py-1">{r.data.full_name}</td><td className="px-2 py-1">{r.data.passport_number}</td><td className="px-2 py-1">{r.data.phone_number}</td>
                      <td className="px-2 py-1">{r.ok ? '✓' : r.problems.join('; ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" onClick={add} disabled={busy || !prev.ok} data-excel-add
              className="rounded-xl bg-emerald-600 py-3 text-base font-bold text-white disabled:opacity-50">Add {prev.ok} girl{prev.ok === 1 ? '' : 's'}</button>
          </>)}
          {result && (
            <div className="space-y-1 text-sm" data-import-result>
              <p className="font-semibold text-emerald-700">{result.added.length} added.</p>
              {result.left.map(l => <p key={l.n} className="text-amber-700">Line {l.n} {l.name}: {l.why}</p>)}
            </div>
          )}
        </div>
      </div>, document.body
    )}
  </>)
}
