import { useAuth } from '../context/AuthContext'

/**
 * Adal Keep is locked on this PC — only by Adal (Suspend in Adal Keep Admin), never for a
 * trial or money: those screens are gone (the owner, 2026-12-01). Admin's note is shown;
 * Admin's Unsuspend opens it again. Nothing on this PC is deleted.
 */
export default function LockScreen() {
  const { subscription } = useAuth()
  const pc = subscription?.pcNumber || '------'
  const phone = subscription?.sellerPhone || '0995668080'
  return (
    <div className="lock-screen fixed inset-0 z-[10000] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Adal Keep is locked">
      <div className="lock-backdrop" aria-hidden="true"><span /><span /><span /></div>
      <div className="relative min-h-full flex items-center justify-center px-4 py-8">
        <div className="lock-frame w-full max-w-xl">
          <div className="lock-card p-6 sm:p-10 text-center" data-lock="suspended">
            <div className="text-5xl" aria-hidden="true">⏸️</div>
            <h1 className="mt-4 text-2xl sm:text-3xl font-extrabold text-white">Adal Keep is locked</h1>
            <p className="mt-3 text-slate-300">Locked by Adal. Nothing is deleted.</p>
            {subscription?.suspendNote && <p className="mt-4 rounded-xl bg-white/10 px-4 py-3 text-white" data-lock-note>{subscription.suspendNote}</p>}
            {subscription?.thisPc !== undefined ? (
              <>
                {/* Which PC and why (2026-12-02): this PC's own number, and whose lock it is, with its time. */}
                <p className="mt-5 text-slate-300">Call Adal: <a className="font-bold text-white" href={`tel:${phone}`}>{phone}</a> · This PC <span className="font-mono font-bold text-white" data-this-pc>{subscription.thisPc || '------'}</span></p>
                <p className="mt-2 text-sm text-slate-300" data-lock-why>
                  {subscription.lockHow === 'agency'
                    ? <>Adal Admin locked the office PC <span className="font-mono font-bold text-white">{subscription.lockFrom}</span>; this PC follows it.</>
                    : <>Adal Admin locked this PC.</>}
                  {subscription.suspendedAt && <> Locked {new Date(subscription.suspendedAt).toLocaleString()}.</>}
                </p>
              </>
            ) : (
              <>
                <p className="mt-5 text-slate-300">Call Adal: <a className="font-bold text-white" href={`tel:${phone}`}>{phone}</a> · PC <span className="font-mono font-bold text-white">{pc}</span></p>
                {subscription?.suspendedAt && <p className="mt-2 text-xs text-slate-400">Since {new Date(subscription.suspendedAt).toLocaleString()}</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
