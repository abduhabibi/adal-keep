import Card from './shared/Card'
import MusanedAccountPicker from './MusanedAccountPicker'
import LmisAccountPicker from './LmisAccountPicker'
import AgencyPasswordCard from './AgencyPasswordCard'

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
  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3">Accounts</h2>
      <div className="space-y-5">
        <AgencyPasswordCard />
        <section>
          <h3 className="mb-1 text-sm font-semibold">LMIS</h3>
          <LmisAccountPicker value={null} onChange={noop} manageOnly />
        </section>
        {SITES.map(([name, p]) => (
          <section key={name}>
            <h3 className="mb-1 text-sm font-semibold">{name}</h3>
            <MusanedAccountPicker value={null} onChange={noop} manageOnly {...p} />
          </section>
        ))}
      </div>
    </Card>
  )
}
