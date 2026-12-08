import type { TurnRecord } from '@adventure/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { noticesOf, type GameToast, type ToastTone } from '../lib/notices'
import { objectiveToasts } from '../lib/objectives'

/** How long each toast stays up (ms). */
export const TOAST_MS = 4500
/** At most this many at once (the oldest goes first). */
const MAX_TOASTS = 4

/** The toasts one log entry raises: quest changes (M11), then number and item notices (M12). */
export function entryToasts(entry: TurnRecord): GameToast[] {
  return [...objectiveToasts(entry), ...noticesOf(entry.events, `${entry.n}:n`)]
}

/**
 * Toasts over the top of the scene for log entries that arrive while playing (opening a save
 * replays nothing): quest changes (M11) and every change to the player's health, gold or stats or
 * a spent item (M12). `turns` are the revealed entries (the M10 scene gate), so a toast never runs
 * ahead of its scene. `push` adds one that no entry carries (M12: a rejected input).
 */
export function useGameToasts(turns: readonly TurnRecord[], ready: boolean): { toasts: GameToast[]; push: (text: string, tone: ToastTone) => void } {
  const newest = turns.at(-1)?.n ?? -1
  // Highest entry already turned into toasts (null until the log first loads). Adjusted during render.
  const [seen, setSeen] = useState<number | null>(null)
  const [toasts, setToasts] = useState<GameToast[]>([])
  if (ready && seen === null) setSeen(newest)
  else if (seen !== null && newest > seen) {
    const fresh = turns.filter((t) => t.n > seen).flatMap(entryToasts)
    setSeen(newest)
    if (fresh.length) setToasts((cur) => [...cur, ...fresh].slice(-MAX_TOASTS))
  }
  const counter = useRef(0)
  const push = useCallback((text: string, tone: ToastTone) => {
    counter.current += 1
    const key = `local:${counter.current}`
    setToasts((cur) => [...cur, { key, text, tone }].slice(-MAX_TOASTS))
  }, [])
  const first = toasts[0]?.key ?? null
  useEffect(() => {
    if (first === null) return
    const t = setTimeout(() => setToasts((cur) => cur.filter((x) => x.key !== first)), TOAST_MS)
    return () => clearTimeout(t)
  }, [first])
  return { toasts, push }
}
