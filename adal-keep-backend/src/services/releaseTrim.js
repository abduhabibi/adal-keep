/**
 * Each release removes what it replaces (2026-12-03, the owner: "when you release an update, make sure you remove what
 * you have changed, instead of adding it up"). Supabase Storage held 135 files no PC needed any more (969 MB: every
 * older AdalKeep.exe / adal-companion.exe / adal-agent.exe, online pages and patches), because only the release
 * archives were ever cleaned. Now, after a release is published, everything under release/, programs/ and online/ that
 * neither the new release nor the one before it (its signed way back, manifest.rollback) names is removed.
 * Kept always: release/latest.json, early.json, rollout*.json, and everything outside those three folders (phone/,
 * licenses/, billing/). Off: ADAL_TRIM_OLD=0 (only the release archives beyond the newest 3, as before).
 */
export const trimOldOn = () => process.env.ADAL_TRIM_OLD !== '0'
export const TRIM_DIRS = ['release', 'release/patches', 'programs', 'programs/patches', 'online', 'online/patches']

/** Every Storage path a manifest names, and the one before it (manifest.rollback). */
export function namedBy(manifest, depth = 0) {
  const out = new Set()
  const walk = (o) => {
    if (!o || typeof o !== 'object') return
    for (const [k, v] of Object.entries(o)) {
      if (k === 'rollback') continue
      if (typeof v === 'string' && /^(release|programs|online)\//.test(v)) out.add(v)
      else walk(v)
    }
  }
  if (!manifest) return out
  walk(manifest)
  if (manifest.sha) out.add(`release/${manifest.sha}.json`)
  const prev = manifest.rollback?.manifest
  if (prev && depth === 0) for (const p of namedBy(prev, 1)) out.add(p)
  return out
}

/** The paths (all under release/ programs/ online/) that can go once `manifest` is published. */
export function unneeded(paths, manifest) {
  if (!manifest?.sha) return []
  const keep = namedBy(manifest)
  return paths.filter(p => /^(release|programs|online)\//.test(p) && !keep.has(p) && !/^release\/(latest|early|rollout)[\w.-]*\.json$/.test(p))
}
