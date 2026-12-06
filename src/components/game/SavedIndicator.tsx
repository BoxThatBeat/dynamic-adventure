import { timeAgo, useNow } from '../../lib/time'

/** "Saved" flash for a few seconds after each step, then a quiet "Auto-saved 2 min ago". */
export function SavedIndicator({ flashAt, updatedAtMs }: { flashAt: number | null; updatedAtMs: number }) {
  const now = useNow(1000)
  const flashing = flashAt !== null && now - flashAt < 3000
  return (
    <span role="status" className={`min-w-0 truncate whitespace-nowrap text-xs ${flashing ? 'text-emerald-300' : 'text-slate-500'}`} data-testid="saved-indicator">
      {flashing ? (
        <>
          <svg viewBox="0 0 16 16" className="mr-1 inline h-3 w-3" aria-hidden="true">
            <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Saved
        </>
      ) : (
        `Auto-saved ${timeAgo(Math.min(updatedAtMs, now), now)}`
      )}
    </span>
  )
}
