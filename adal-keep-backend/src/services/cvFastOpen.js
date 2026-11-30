/**
 * cvFastOpen.js — the CV page opens fast (the owner, 2026-11-30: "whenever I click to create a CV,
 * I need it to load fast"). The preview carried every picture of hers inside the page (several MB
 * of text over Main's Wi-Fi each time it was drawn). Now the preview has, for each big picture:
 *   - a tiny blurred stand-in inside the page (a few KB: the CV shows at once),
 *   - the full picture, exactly the bytes the CV uses (never smaller: the photo-quality rule),
 *     by its own address /api/cv/img/<hash>, kept by the browser: a second template or a second
 *     look shows it with no download at all.
 * The PDF is not touched (it keeps every picture inside it, at full quality).
 * The pictures are kept in the PC's temp folder (two days). Off: ADAL_CV_FAST_OPEN=0.
 */
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

export const fastOpenOn = (env = process.env) => env.ADAL_CV_FAST_OPEN !== '0'
const DIR = () => process.env.ADAL_CV_IMG_DIR || path.join(os.tmpdir(), 'adal-cv-img')
const MIN_CHARS = 40 * 1024            // smaller pictures stay inside the page
const KEEP_MS = 2 * 86400e3
const DATA_URI = /data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)/g
const EXT = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' }
const TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }

const blurs = new Map()   // hash → tiny stand-in data URI (made behind: the first look goes without one)
const known = new Map()   // a picture already seen (its length and ends) → { hash, ext }: no hashing or writing again
const sig = (uri) => `${uri.length}:${uri.slice(24, 120)}:${uri.slice(-96)}`
let cleaned = false
function clean() {
  if (cleaned) return
  cleaned = true
  try { for (const f of fs.readdirSync(DIR())) { const p = path.join(DIR(), f); if (Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { force: true }) } } catch {}
}

/** A tiny blurred copy (about 40 px wide), shown while the full one comes. */
async function standIn(buf) {
  try {
    const sharp = (await import('sharp')).default
    const small = await sharp(buf).rotate().resize({ width: 40, height: 40, fit: 'inside' }).blur(1.2).jpeg({ quality: 50 }).toBuffer()
    return `data:image/jpeg;base64,${small.toString('base64')}`
  } catch { return '' }
}

/**
 * The preview page with its big pictures by address. origin: where this window reaches the PC
 * ("http://192.168.1.8:4000"); the page is shown from a blob, so the addresses are whole.
 */
export async function lightPreview(html, origin) {
  if (!fastOpenOn() || !origin) return html
  clean()
  fs.mkdirSync(DIR(), { recursive: true })
  const found = new Map()
  for (const m of html.matchAll(DATA_URI)) {
    if (m[0].length < MIN_CHARS || found.has(m[0])) continue
    let k = known.get(sig(m[0]))
    const file = k ? path.join(DIR(), `${k.hash}.${k.ext}`) : null
    if (!k || !fs.existsSync(file)) {
      const hash = crypto.createHash('sha1').update(m[2]).digest('hex').slice(0, 24)
      k = { hash, ext: EXT[m[1]] || 'jpg' }
      const f = path.join(DIR(), `${hash}.${k.ext}`)
      if (!fs.existsSync(f)) { const buf = Buffer.from(m[2], 'base64'); fs.writeFileSync(f + '.tmp', buf); fs.renameSync(f + '.tmp', f) }
      known.set(sig(m[0]), k); if (known.size > 300) known.delete(known.keys().next().value)
    }
    const { hash, ext } = k
    if (!blurs.has(hash)) {
      blurs.set(hash, '')   // made behind; the next preview shows it
      fs.promises.readFile(path.join(DIR(), `${hash}.${ext}`)).then(standIn).then(b => blurs.set(hash, b)).catch(() => {})
      if (blurs.size > 300) blurs.delete(blurs.keys().next().value)
    }
    found.set(m[0], { url: `${origin}/api/cv/img/${hash}.${ext}`, blur: blurs.get(hash) })
  }
  if (!found.size) return html
  let out = html
  // In an <img>: the stand-in now, the full picture as soon as it has arrived (never shown half).
  out = out.replace(/(<img\b[^>]*?\bsrc=)(["'])(data:image\/[^"']+)\2/gi, (all, pre, q, uri) => {
    const f = found.get(uri)
    return f ? (f.blur ? `${pre}${q}${f.blur}${q} data-adal-full=${q}${f.url}${q}` : `${pre}${q}${f.url}${q}`) : all
  })
  // Anywhere else (a CSS background): the full picture by its address.
  for (const [uri, f] of found) out = out.split(uri).join(f.url)
  const swap = `<script>(function(){document.querySelectorAll('img[data-adal-full]').forEach(function(i){var u=i.getAttribute('data-adal-full');if(i.src===u)return;var f=new Image();f.onload=function(){i.src=u};f.src=u})})()</script>`
  const at = out.toLowerCase().lastIndexOf('</body>')
  return at >= 0 ? out.slice(0, at) + swap + out.slice(at) : out + swap
}

/** GET /api/cv/img/:name — one full picture of a preview (the browser keeps it). */
export function sendImage(req, res) {
  const m = String(req.params.name || '').match(/^([a-f0-9]{24})\.(jpg|png|webp|gif)$/)
  if (!m) return res.status(400).end()
  const file = path.join(DIR(), `${m[1]}.${m[2]}`)
  if (!fs.existsSync(file)) return res.status(404).end()
  res.set('Cache-Control', 'private, max-age=86400, immutable')
  res.type(TYPE[m[2]]).sendFile(file, { cacheControl: false })
}
