/**
 * The profiles list, asked for once and shared by the pages that need all of
 * it (Profiles, Brokers, Checklist): going from one to the other does not
 * download thousands of profiles again. Kept 30 s in memory and on the device
 * (deviceCache) — a visit shows the saved list at once (onSaved), the fresh
 * one comes in behind it. Anything saved from this device makes the next ask
 * a fresh one.
 */
import api from '../services/api'
import { cachedGet } from './deviceCache'
import { isList } from './changedOnly'

const KEEP_MS = 30_000
// What a list needs of each girl (a phone's and the online copy have only the whole rows).
const URL_ = () => isList('/profiles/list') ? '/profiles/list' : '/profiles'
let hit = null // { at, promise }
let last = null // the list as last seen by this window: a page opens with it, at once
export const lastProfiles = () => last

api.interceptors.response.use((r) => {
  if (r?.config?.method && r.config.method.toLowerCase() !== 'get') hit = null
  return r
})

export function profilesList({ fresh = false, onSaved } = {}) {
  if (!fresh && hit && Date.now() - hit.at < KEEP_MS) {
    // Still on its way (a slow line): the copy kept on this device shows meanwhile.
    if (onSaved) import('./deviceCache').then(d => d.saved(URL_())).then(old => { if (old !== undefined) onSaved(last || old) }).catch(() => {})
    return hit.promise
  }
  const promise = cachedGet(URL_(), { onSaved: onSaved && ((d) => { if (!last) last = d || []; onSaved(d) }) }).then(d => (last = d || []))
  hit = { at: Date.now(), promise }
  promise.catch(() => { if (hit?.promise === promise) hit = null })
  return promise
}

export const forgetProfiles = () => { hit = null }
/** A girl deleted here: out of the list this window has, at once (lib/fastDelete.js); put back when undone (the next look). */
export const dropFromLast = (id) => { if (last) last = last.filter(p => String(p.id) !== String(id)); hit = null }
