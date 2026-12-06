import type { TurnRecord } from '@adventure/shared'
import { useEffect, useState } from 'react'

/**
 * The newest log entry while it is "fresh": it arrived after the log first loaded (so opening
 * a save does not replay old hit effects) and less than `ms` ago. Drives one-shot combat
 * feedback (hit marks, sprite shake).
 */
export function useFreshEntry(turns: readonly TurnRecord[], ready: boolean, ms: number): TurnRecord | null {
  const newest = turns.at(-1) ?? null
  // Entry number already on screen when the log loaded (-1: empty log). Set once, during render.
  const [baseline, setBaseline] = useState<number | null>(null)
  if (ready && baseline === null) setBaseline(newest?.n ?? -1)
  const fresh = baseline !== null && newest && newest.n > baseline ? newest : null
  const [expired, setExpired] = useState<number | null>(null)
  const freshN = fresh?.n ?? null
  useEffect(() => {
    if (freshN === null) return
    const t = setTimeout(() => setExpired(freshN), ms)
    return () => clearTimeout(t)
  }, [freshN, ms])
  return fresh && fresh.n !== expired ? fresh : null
}
