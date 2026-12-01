/**
 * refineV3.js — a Refine a person can SEE, still the same girl (the owner, 2026-12-01, on a 331×346 photo: "I can't see
 * the difference"). The faithful refine at "same size" changed almost nothing visible on a tiny, blurry, blocky photo.
 *
 *   1. JPEG blocks out: the brightness is smoothed only where the picture is flat (the 8×8 blocks live there), never across
 *      an edge (eyes, lips, hair, outline), and at most halfway — skin keeps its texture, never plastic. The colour
 *      channels get a light blur (the blotches).
 *   2. A small photo (long side under 800 px) is enlarged 2× (Lanczos); a bigger one keeps its size. Never smaller.
 *      (Real-ESRGAN is used on top when its approved model file is on this PC and ADAL_REFINE_ESRGAN=1 — faithfulRefine.js;
 *      it is not downloaded by this code.)
 *   3. Edges sharpened, flat parts hardly at all (sharp's two-amount unsharp mask): eyes, brows, hair snap; skin does not.
 *   4. The background only: a plain light backdrop (the frame's border, uniform) is brought to neutral and a little
 *      brighter — her face, skin, hijab and clothes (colours unlike the backdrop) are left exactly as they are.
 *   5. JPEG quality 95, 4:4:4.
 * Measured on every result (measure()): sharpness (variance of the Laplacian) before / after, and that she is the same:
 * the result shrunk back to the original's size has the same structure (SSIM), the same outlines in the same places
 * (edge-map correlation), and her own colours did not move (mean shift outside the backdrop). A result that fails
 * these is not offered: the faithful refine is used instead.
 * Off: ADAL_REFINE_V3=0 (the faithful refine, as before).
 */
import sharp from 'sharp'

export const v3On = (env = process.env) => env.ADAL_REFINE_V3 !== '0'
export const SMALL = 800
const deblockOn = () => process.env.ADAL_REFINE_DEBLOCK !== '0'
export const LIMITS = { ssim: 0.9, edges: 0.85, shift: 2.0 }

const lumaOf = (raw, n) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = 0.299 * raw[i * 3] + 0.587 * raw[i * 3 + 1] + 0.114 * raw[i * 3 + 2]; return y }
async function blurPlane(plane, w, h, sigma) {
  const b = Buffer.alloc(w * h); for (let i = 0; i < b.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(plane[i])))
  const out = await sharp(b, { raw: { width: w, height: h, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer()
  return Float32Array.from(out)
}
function gradient(y, w, h) {
  const g = new Float32Array(w * h)
  for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) {
    const i = r * w + c
    const gx = y[i + 1] - y[i - 1], gy = y[i + w] - y[i - w]
    g[i] = Math.sqrt(gx * gx + gy * gy)
  }
  return g
}
/**
 * JPEG blocks: the step at each 8-pixel block border is spread over the 3 pixels on each side when both sides are flat
 * and the step is small (a real edge — an eye, a lip, her outline — is a big step, or not flat: left alone).
 */
export function deblock(Y, w, h, T = 14, F = 5) {
  const pass = (at, step, len, lines, lineStep) => {
    for (let l = 0; l < lines; l++) for (let b = 8; b < len - 3; b += 8) {
      const o = l * lineStep + b * step
      const p0 = Y[o - step], p1 = Y[o - 2 * step], p2 = Y[o - 3 * step], q0 = Y[o], q1 = Y[o + step], q2 = Y[o + 2 * step]
      const d = q0 - p0
      if (Math.abs(d) >= T || Math.abs(p0 - p2) > F || Math.abs(q0 - q2) > F) continue
      Y[o - 3 * step] = p2 + d / 8; Y[o - 2 * step] = p1 + d / 4; Y[o - step] = p0 + 3 * d / 8
      Y[o] = q0 - 3 * d / 8; Y[o + step] = q1 - d / 4; Y[o + 2 * step] = q2 - d / 8
    }
  }
  pass(0, 1, w, h, w)   // the vertical borders, row by row
  pass(0, w, h, w, 1)   // the horizontal ones, column by column
  return Y
}
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))

/** Steps 1 and 4 on the original pixels (raw RGB): blocks and blotches out, the backdrop neutral. → { raw, mask } */
async function clean(raw, w, h) {
  const n = w * h
  const Y = deblockOn() ? deblock(lumaOf(raw, n), w, h) : lumaOf(raw, n)
  const Cb = new Float32Array(n), Cr = new Float32Array(n)
  for (let i = 0; i < n; i++) { const r = raw[i * 3], g = raw[i * 3 + 1], b = raw[i * 3 + 2]; Cb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b; Cr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b }
  const [Ys, Cbs, Crs] = await Promise.all([blurPlane(Y, w, h, 0.9), blurPlane(Cb, w, h, 1.2), blurPlane(Cr, w, h, 1.2)])
  const G = gradient(await blurPlane(Y, w, h, 0.6), w, h)
  // flat → smoothed (at most 50 %); an edge (gradient over ~14) → untouched
  const out = Buffer.alloc(n * 3)
  for (let i = 0; i < n; i++) {
    const k = 0.5 * Math.max(0, 1 - G[i] / 14)
    const y = Y[i] + k * (Ys[i] - Y[i]), cb = Cbs[i] - 128, cr = Crs[i] - 128
    out[i * 3] = clamp(y + 1.402 * cr); out[i * 3 + 1] = clamp(y - 0.344136 * cb - 0.714136 * cr); out[i * 3 + 2] = clamp(y + 1.772 * cb)
  }
  // The backdrop: the frame's border, when it is one plain light colour.
  const border = []
  const bw = Math.max(2, Math.round(Math.min(w, h) * 0.05))
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (r < bw || c < bw || c >= w - bw) border.push(r * w + c)   // not the bottom: her clothes
  const med = [0, 1, 2].map(ch => { const v = border.map(i => out[i * 3 + ch]).sort((a, b) => a - b); return v[v.length >> 1] })
  const spread = Math.sqrt(border.reduce((s, i) => s + [0, 1, 2].reduce((t, ch) => t + (out[i * 3 + ch] - med[ch]) ** 2, 0), 0) / border.length / 3)
  const light = 0.299 * med[0] + 0.587 * med[1] + 0.114 * med[2]
  const mask = new Float32Array(n)
  if (light > 110 && spread < 28) {
    const T = 38
    for (let i = 0; i < n; i++) { const d = Math.sqrt((out[i * 3] - med[0]) ** 2 + (out[i * 3 + 1] - med[1]) ** 2 + (out[i * 3 + 2] - med[2]) ** 2); mask[i] = Math.max(0, 1 - d / T) }
    const soft = await blurPlane(mask.map(v => v * 255), w, h, 2)
    for (let i = 0; i < n; i++) mask[i] = Math.min(mask[i], soft[i] / 255)   // only shrinks: never spreads onto her
    const target = Math.min(245, Math.max(...med) * 1.06)
    const gain = med.map(v => Math.max(0.85, Math.min(1.2, target / Math.max(1, v))))
    for (let i = 0; i < n; i++) if (mask[i] > 0) for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = clamp(out[i * 3 + ch] * (1 + mask[i] * (gain[ch] - 1)))
  }
  return { raw: out, mask }
}

/** Variance of the Laplacian of the brightness (higher = sharper). */
export function sharpness(raw, w, h) {
  const y = lumaOf(raw, w * h); let s = 0, s2 = 0, n = 0
  for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) { const i = r * w + c; const l = y[i - 1] + y[i + 1] + y[i - w] + y[i + w] - 4 * y[i]; s += l; s2 += l * l; n++ }
  return n ? s2 / n - (s / n) ** 2 : 0
}
/** SSIM of the brightness on 8×8 windows (1 = the same picture). */
function ssim(a, b, w, h) {
  const C1 = 6.5025, C2 = 58.5225; let tot = 0, cnt = 0
  for (let r = 0; r + 8 <= h; r += 4) for (let c = 0; c + 8 <= w; c += 4) {
    let ma = 0, mb = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (r + y) * w + c + x; ma += a[i]; mb += b[i] }
    ma /= 64; mb /= 64; let va = 0, vb = 0, cv = 0
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (r + y) * w + c + x; va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; cv += (a[i] - ma) * (b[i] - mb) }
    va /= 63; vb /= 63; cv /= 63
    tot += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)); cnt++
  }
  return cnt ? tot / cnt : 1
}
function corr(a, b) { const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i] } ma /= n; mb /= n; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y } return sa && sb ? s / Math.sqrt(sa * sb) : 1 }

/** The checks: { sharpness: { before, plain, after }, same: { ssim, edges, shift, ok } }. mask: the backdrop (left out of the colour check). */
export async function measure(inRaw, iw, ih, outBuf, mask = null) {
  const back = await sharp(outBuf).resize({ width: iw, height: ih, fit: 'fill', kernel: 'lanczos3' }).removeAlpha().raw().toBuffer()
  const o = await sharp(outBuf).metadata()
  const outRaw = await sharp(outBuf).removeAlpha().raw().toBuffer()
  const plain = await sharp(inRaw, { raw: { width: iw, height: ih, channels: 3 } }).resize({ width: o.width, height: o.height, fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
  const n = iw * ih, ya = lumaOf(inRaw, n), yb = lumaOf(back, n)
  const edges = corr(gradient(ya, iw, ih), gradient(yb, iw, ih))
  let sh = [0, 0, 0], cnt = 0
  for (let i = 0; i < n; i++) if (!mask || mask[i] < 0.05) { for (let ch = 0; ch < 3; ch++) sh[ch] += back[i * 3 + ch] - inRaw[i * 3 + ch]; cnt++ }
  const shift = cnt ? Math.max(...sh.map(v => Math.abs(v / cnt))) : 0
  const s = ssim(ya, yb, iw, ih)
  return {
    sharpness: { before: +sharpness(inRaw, iw, ih).toFixed(1), plain: +sharpness(plain, o.width, o.height).toFixed(1), after: +sharpness(outRaw, o.width, o.height).toFixed(1) },
    same: { ssim: +s.toFixed(3), edges: +edges.toFixed(3), shift: +shift.toFixed(2), ok: s >= LIMITS.ssim && edges >= LIMITS.edges && shift <= LIMITS.shift },
  }
}

/** → { buf, width, height, from, scale, engine: 'v3', check } — or throws (the caller falls back to the faithful refine). size: 'auto' | 'original' | '2x'. */
export async function refineV3(input, { size = 'auto' } = {}) {
  const { data, info } = await sharp(input).rotate().toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const w = info.width, h = info.height
  const scale = size === '2x' || (size === 'auto' && Math.max(w, h) < SMALL) ? 2 : 1
  const { raw, mask } = await clean(data, w, h)
  let img = sharp(raw, { raw: { width: w, height: h, channels: 3 } })
  if (scale > 1) img = img.resize({ width: w * scale, height: h * scale, kernel: 'lanczos3', fit: 'fill' })
  img = img.sharpen({ sigma: scale > 1 ? 1.5 : 1.0, m1: 0.3, m2: 2.6, x1: 2.5, y2: 12, y3: 18 })
  const buf = await img.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
  const check = await measure(data, w, h, buf, mask)
  return { buf, width: w * scale, height: h * scale, from: { width: w, height: h }, scale, engine: 'v3', blend: 0, check, note: '' }
}
