/**
 * Power cut or a full disk while a small state file is written (2026-12-02 review): fs.writeFileSync over the file
 * itself can leave it empty or half — main-pc.json empty makes a Companion start as a new main PC of its own;
 * backup-state.json empty sends every document to Telegram again over the slow line.
 *   writeJsonSafe: into <file>.tmp, flushed to the disk, then put in its place in one step (rename); the one before
 *                  is kept as <file>.bak. A full disk fails the write and leaves the old file whole.
 *   readJsonSafe:  the file; if it is empty or broken, the .bak; else the fallback.
 * Off: ADAL_SAFE_FILES=0 (written in place, read as before).
 */
import fs from 'fs'
import path from 'path'

export const safeFilesOn = () => process.env.ADAL_SAFE_FILES !== '0'

export function writeJsonSafe(file, obj, { space = 1, mode } = {}) {
  const text = JSON.stringify(obj, null, space)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (!safeFilesOn()) return fs.writeFileSync(file, text, mode ? { mode } : undefined)
  const tmp = `${file}.tmp`
  const fd = fs.openSync(tmp, 'w', mode)
  try { fs.writeSync(fd, text); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  try { if (fs.statSync(file).size > 2) fs.copyFileSync(file, `${file}.bak`) } catch {}
  fs.renameSync(tmp, file)
}

export function readJsonSafe(file, fallback = {}) {
  const read = (f) => { const t = fs.readFileSync(f, 'utf8'); if (!t.trim()) throw new Error('empty'); return JSON.parse(t) }
  try { return read(file) ?? fallback } catch (e) {
    if (!safeFilesOn() || e.code === 'ENOENT' && !fs.existsSync(`${file}.bak`)) return fallback
    try { const v = read(`${file}.bak`); console.warn(`[files] ${path.basename(file)} was ${e.code === 'ENOENT' ? 'missing' : 'broken'}: the copy before it is used`); return v ?? fallback } catch { return fallback }
  }
}
