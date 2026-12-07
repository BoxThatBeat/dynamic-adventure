import type { TurnRecord } from '@adventure/shared'
import { useEffect, useState } from 'react'
import { objectiveToasts, type ObjectiveToast } from '../lib/objectives'

/** How long each quest toast stays up (ms). */
export const TOAST_MS = 4500
/** At most this many at once (the oldest goes first). */
const MAX_TOASTS = 3

/**
 * Quest toasts (M11) for log entries that arrive while playing: opening a save replays nothing.
 * `turns` are the revealed entries (the M10 scene gate), so a toast never runs ahead of its scene.
 */
export function useObjectiveToasts(turns: readonly TurnRecord[], ready: boolean): ObjectiveToast[] {
  const newest = turns.at(-1)?.n ?? -1
  // Highest entry already turned into toasts (null until the log first loads). Adjusted during render.
  const [seen, setSeen] = useState<number | null>(null)
  const [toasts, setToasts] = useState<ObjectiveToast[]>([])
  if (ready && seen === null) setSeen(newest)
  else if (seen !== null && newest > seen) {
    const fresh = turns.filter((t) => t.n > seen).flatMap(objectiveToasts)
    setSeen(newest)
    if (fresh.length) setToasts((cur) => [...cur, ...fresh].slice(-MAX_TOASTS))
  }
  const first = toasts[0]?.key ?? null
  useEffect(() => {
    if (first === null) return
    const t = setTimeout(() => setToasts((cur) => cur.filter((x) => x.key !== first)), TOAST_MS)
    return () => clearTimeout(t)
  }, [first])
  return toasts
}
