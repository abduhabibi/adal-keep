// The Tailscale setup is out of Settings (the owner, 2026-12-02); nothing is deleted. It comes back with ?adal_tailscale=1 (kept in
// localStorage 'adal-tailscale'; ?adal_tailscale=0 hides it again). Only the setup UI is hidden: connecting to a PC by address still works.
const KEY = 'adal-tailscale'
try { const q = new URLSearchParams(location.search); if (q.has('adal_tailscale')) localStorage.setItem(KEY, q.get('adal_tailscale') === '1' ? '1' : '0') } catch {}
export const tailscaleSetupShown = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
