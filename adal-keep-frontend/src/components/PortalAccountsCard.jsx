import Card from './shared/Card'
import MusanedAccountPicker from './MusanedAccountPicker'
import LmisAccountPicker from './LmisAccountPicker'
import AgencyPasswordSection from './AgencyPasswordSection'
import { useEffect, useState } from 'react'
import api from '../services/api'
import { agencyPasswordUiOn } from '../lib/portalAccounts'

/**
 * Every site account in one place (the owner, 2026-12-02): Musaned, LMIS, Tasheer, Enjaz, insurance. Add, edit, delete and set the
 * default here; the profile page and the AI actions only pick one by name and never show a password (lib/portalAccounts.js; off:
 * adal-off = "portals"). The passwords stay in the vault as they are: these are the same lists, nothing is copied or recreated.
 */
const noop = () => {}
const SITES = [
  ['Musaned', { endpoint: '/musaned/accounts', what: 'Musaned', placeholder: 'Nuzla Musaned' }],
  ['Tasheer', { endpoint: '/tasheer/accounts', what: 'Tasheer', placeholder: 'Nuzla Tasheer', userLabel: 'Username' }],
  ['Insurance', { endpoint: '/insurance/accounts', what: 'insurance', placeholder: 'Nuzla FetaP', userLabel: 'Username / email' }],
  ['Enjaz', { endpoint: '/visa/accounts', what: 'visa platform', placeholder: 'Nuzla visa', userLabel: 'Login Name' }],
]

export default function PortalAccountsCard() {
  // One password for the agency (AgencyPasswordSection; off: adal-off = "agency-password", or ADAL_AGENCY_PASSWORD=0).
  const [agency, setAgency] = useState({ on: false, set: false })
  useEffect(() => {
    if (agencyPasswordUiOn()) api.get('/portals/agency-password').then(r => setAgency({ on: !!r.data?.on, set: !!r.data?.set })).catch(() => {})
  }, [])
  const agencySet = agency.on && agency.set
  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3">Accounts</h2>
      <div className="space-y-5">
        {agency.on && <AgencyPasswordSection status={agency} onChange={setAgency} />}
        <section>
          <h3 className="mb-1 text-sm font-semibold">LMIS</h3>
          <LmisAccountPicker value={null} onChange={noop} manageOnly agencySet={agencySet} />
        </section>
        {SITES.map(([name, p]) => (
          <section key={name}>
            <h3 className="mb-1 text-sm font-semibold">{name}</h3>
            <MusanedAccountPicker value={null} onChange={noop} manageOnly agencySet={agencySet} {...p} />
          </section>
        ))}
      </div>
    </Card>
  )
}
