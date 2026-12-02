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

## Short words, batch 1 (2026-12-02; off: ADAL_SHORT_WORDS=0 or `?adal_off=shortwords`, as before)
27 explanation lines on 22 pages/components moved onto `Say` (lib/shortWords.jsx): the ones a person needs to act (how to link WhatsApp, the other PC's
number, the PIN note, what Refine does, how SMS codes are read, "sign in once in its tab") sit behind ⓘ; the pure explanations are gone from the screen
(sign-up blurb, "harder to read" hint, drag-to-order hint, queue hint, role explanation, the examples such as "e.g. 47040" went with the line).
With the switch off every line shows exactly as before. Pages/components: WhatsAppLinkPage, SignUpAgency, ProfileFormPage (appointments hint), ProfileDetailPage, ChatPage,
PcAccessGate, EmployeeSignIn, PassportFirst, CVTemplateDesignPage, RefineCompare, HelpButton, ProfileAutomations, OneTab, WhatsAppNotice, AgencyMobile, StaffRoles,
WaitingRuns, SmsCodesSwitch, SiteBoards, WhatsAppConnect. Found by scanning JSX for long plain-text lines; text inside strings/arrays/props and the release-note
lists were not reached: the next batches.
