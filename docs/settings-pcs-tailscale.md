# Settings: PCs section, Tailscale out (2026-12-02)

## PCs (off: `?adal_off=pcstab`)
A new Settings tab, **PCs**, next to Agency: Connected devices, The agency's PCs and PCs working together. They are removed from the Agency tab
(the Agency tab keeps the agency settings, PC number and the Office PC & phones card). Nothing else changed; off puts them back where they were.
Code: `lib/pcsTab.js`, `pages/SettingsPage.jsx`.

## Tailscale setup out (shown again with `?adal_tailscale=1`)
Settings → Agency → Office PC & phones no longer shows the Tailscale addresses, "Turn on https" or the step-by-step "Tailscale setup" guide
(`lib/tailscaleSetup.js`; `?adal_tailscale=1` brings them back and remembers it, `=0` hides them again). Nothing is deleted. Only the Settings UI is hidden:
PCs still connect by address, the backend and the Go launcher still read Tailscale addresses (the launcher has no setup screen, only the address lookup).
NOT touched: the USB installer still bundles the Tailscale MSI (`adal-installer/usb/deps/prepare-deps.ps1`): dropping it is an installer rebuild, say if wanted.
