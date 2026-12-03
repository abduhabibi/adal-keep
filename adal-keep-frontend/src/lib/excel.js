/**
 * Excel out (backend services/excelIo.js): any list → an .xlsx the browser saves. Off: ADAL_EXCEL=0 on the PC
 * (the PC answers 404, the buttons say so), or ?adal_off=excel on this window (no Excel buttons).
 */
import api from '../services/api'
import { off } from './offSwitch'

export const excelShown = () => !off('excel')
/** rows: [[heading, …], [cell, …], …] or sheets: [{ name, rows }]. */
export async function exportExcel(name, rowsOrSheets) {
  const sheets = Array.isArray(rowsOrSheets) && rowsOrSheets[0]?.rows ? rowsOrSheets : [{ name, rows: rowsOrSheets }]
  const r = await api.post('/excel/export', { name, sheets }, { responseType: 'blob' })
  const url = URL.createObjectURL(r.data)
  const a = document.createElement('a')
  a.href = url; a.download = `${String(name).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Adal Keep'}.xlsx`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
/** An error of a blob call (its JSON is inside the blob). */
export async function blobError(e) {
  try { const t = await e?.response?.data?.text?.(); return JSON.parse(t).error } catch { return e?.response?.data?.error || e?.message || 'Could not export' }
}
