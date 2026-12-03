import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'
import Button from './shared/Button'
import Input from './shared/Input'

/** Settings → WhatsApp Business (the official sender, optional, off by default). The token is sealed on the PC and never shown again. */
export default function WhatsAppBusinessCard() {
  const [c, setC] = useState(null)
  const [id, setId] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api.get('/wa-business').then(r => { setC(r.data); setId(r.data.phone_number_id || '') }).catch(() => setC({ allowed: false }))
  useEffect(() => { load() }, [])
  if (!c || c.allowed === false) return null
  const save = async (patch) => {
    setBusy(true)
    try { const r = await api.put('/wa-business', { phone_number_id: id, ...(token ? { token } : {}), ...patch }); setC(r.data); setToken(''); toast.success('Saved') }
    catch (e) { toast.error(e.response?.data?.error || e.message) }
    setBusy(false)
  }
  const test = async () => { setBusy(true); try { const r = await api.post('/wa-business/test'); toast.success(`Works: ${r.data.number}${r.data.name ? ` · ${r.data.name}` : ''}`) } catch (e) { toast.error(e.response?.data?.error || e.message) } setBusy(false) }
  return (
    <Card data-wa-business>
      <h2 className="font-display text-lg font-bold mb-3">WhatsApp Business</h2>
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!c.enabled} disabled={busy} onChange={e => save({ enabled: e.target.checked })} /> Send CVs through it</label>
        <Input value={id} onChange={e => setId(e.target.value)} placeholder="Phone number ID" />
        <Input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={c.token_set ? 'Token set — type to replace' : 'Access token'} autoComplete="off" />
        <div className="flex gap-2 justify-end">
          <Button variant="secondary" onClick={test} disabled={busy || !c.token_set}>Test</Button>
          <Button onClick={() => save({})} isLoading={busy}>Save</Button>
        </div>
      </div>
    </Card>
  )
}
