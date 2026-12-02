// The connected PCs have their own Settings section, "PCs" (the owner, 2026-12-02). Off: localStorage 'adal-off' holding "pcstab" (or ?adal_off=pcstab):
// they sit in the Agency tab as before.
import { off } from './offSwitch'
export const pcsTabOn = () => !off('pcstab')
