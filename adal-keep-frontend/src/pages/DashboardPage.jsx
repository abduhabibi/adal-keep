import MorningSignIn from '../components/MorningSignIn'
import MorningHeader from '../components/MorningHeader'
import { onPhone } from '../lib/phoneMode'
import { useAuth } from '../context/AuthContext'
import { lastPlace } from '../lib/lastPlace'
import { newestPlace } from '../lib/placeKeeper'
import api from '../services/api'
import { useEffect, useState } from 'react'
import { BackupLine, DaySummaryCard } from '../components/OfficeCards'

// The page everyone lands on (written in Amharic; English from lib/i18n.js).
// Calm: the greeting with one Tasks button and "Continue where you left off",
// then the morning sign-in. No counts, and nothing asked of the PC for them.
export default function DashboardPage() {
  const { company, activeEmployee } = useAuth()
  // This window's own, or the PC's when it is newer (after a restart, another window): lib/placeKeeper.js.
  const [place, setPlace] = useState(() => lastPlace())
  useEffect(() => { let on = true; newestPlace(lastPlace(), api.get).then(p => { if (on && p) setPlace(p) }); return () => { on = false } }, [activeEmployee?.id])
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <MorningHeader name={activeEmployee?.name || ''} company={company} place={place} />
      {!onPhone() && <MorningSignIn />}
      {!onPhone() && <BackupLine />}
      <DaySummaryCard />
    </div>
  )
}
