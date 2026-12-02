// Passwords live in Settings → Portals only (the owner, 2026-12-02): the profile page and the AI actions pick an account by name.
// Off: localStorage 'adal-off' holding "portals" (or ?adal_off=portals) — the profile page shows and edits accounts as before.
import { off } from './offSwitch'
export const portalsOn = () => !off('portals')
// One password for the agency (the owner, 2026-12-02): set in Settings → Portals, every account without its own uses it.
// Off: adal-off holding "agency-password" (here), or ADAL_AGENCY_PASSWORD=0 on the PC (the server says { on: false }).
export const agencyPasswordUiOn = () => !off('agency-password')
