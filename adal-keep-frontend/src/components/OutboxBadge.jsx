import { useEffect, useState } from 'react'

/** Phone: "n waiting to send" while something done with no internet is kept on the phone (cloud/outbox.js). */
export default function OutboxBadge() {
  const [o, setO] = useState({ waiting: 0, failed: 0 })
  useEffect(() => { const f = (e) => setO(e.detail || { waiting: 0, failed: 0 }); window.addEventListener('adal-outbox', f); return () => window.removeEventListener('adal-outbox', f) }, [])
  if (!o.waiting && !o.failed) return null
  return (
    <div data-outbox className="fixed left-3 top-[calc(0.5rem+env(safe-area-inset-top))] z-[60] rounded-full bg-amber-500 px-3 py-1 text-xs font-bold text-white shadow-lg">
      {o.waiting ? `⏳ ${o.waiting} waiting to send` : ''}{o.failed ? ` · ${o.failed} not sent` : ''}
    </div>
  )
}
