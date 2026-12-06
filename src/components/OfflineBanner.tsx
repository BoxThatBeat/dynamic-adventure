import { useEffect, useState } from 'react'
import { useOnline } from '../lib/online'

/**
 * Connection banner (M8): shown while the browser is offline, then "Back online" for a moment.
 * Live data (the story, pictures) reconnects by itself; anything that failed while offline keeps
 * its Retry button.
 */
export function OfflineBanner() {
  const online = useOnline()
  const [wasOffline, setWasOffline] = useState(false)
  const [backShown, setBackShown] = useState(false)
  if (!online && !wasOffline) setWasOffline(true)
  if (online && wasOffline) {
    setWasOffline(false)
    setBackShown(true)
  }
  useEffect(() => {
    if (!backShown) return
    const t = setTimeout(() => setBackShown(false), 2500)
    return () => clearTimeout(t)
  }, [backShown])
  if (online && !backShown) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className={`fixed inset-x-0 top-0 z-[70] flex justify-center px-3 pt-[max(0.25rem,env(safe-area-inset-top))] pointer-events-none`}
    >
      <p className={`pointer-events-auto rounded-b-xl px-4 py-1.5 text-sm font-medium shadow-lg ${online ? 'bg-emerald-600 text-white' : 'bg-amber-400 text-slate-950'}`}>
        {online ? 'Back online.' : "You're offline. The game will reconnect by itself; your progress is saved."}
      </p>
    </div>
  )
}
