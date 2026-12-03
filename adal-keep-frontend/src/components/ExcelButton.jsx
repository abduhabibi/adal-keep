/**
 * "Excel" on a list (the owner, 2026-12-03: "export any list"): rows() gives [[headings], [cells] …] of what
 * the list shows now. Off: ?adal_off=excel (no button) / ADAL_EXCEL=0 on the PC (it says so).
 */
import { useState } from 'react'
import toast from 'react-hot-toast'
import { exportExcel, excelShown, blobError } from '../lib/excel'
import Icon from './shared/Icon'

export default function ExcelButton({ name, rows, className = '' }) {
  const [busy, setBusy] = useState(false)
  if (!excelShown()) return null
  const go = async () => {
    const data = typeof rows === 'function' ? rows() : rows
    if (!data || data.length < 2) return toast.error('Nothing to export')
    setBusy(true)
    try { await exportExcel(name, data) } catch (e) { toast.error(await blobError(e)) } finally { setBusy(false) }
  }
  return (
    <button type="button" onClick={go} disabled={busy} data-excel-export={name} title="Save this list as an Excel file"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:hover:bg-slate-800 print:hidden ${className}`}>
      <Icon name="download" size={16} />{busy ? 'Saving…' : 'Excel'}
    </button>
  )
}
