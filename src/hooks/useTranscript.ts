import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

/** history.state key marking the entry pushed when the phone transcript opened (its value: the adventure id). */
export const TRANSCRIPT_HISTORY_KEY = 'fyoaTranscript'

function entryIsOpen(adventureId: string): boolean {
  try {
    const s: unknown = window.history.state
    return !!s && typeof s === 'object' && (s as Record<string, unknown>)[TRANSCRIPT_HISTORY_KEY] === adventureId
  } catch {
    return false
  }
}

function pushOpenEntry(adventureId: string): void {
  try {
    const s: unknown = window.history.state
    window.history.pushState({ ...(s && typeof s === 'object' ? s : {}), [TRANSCRIPT_HISTORY_KEY]: adventureId }, '')
  } catch {
    // history unavailable (sandboxed frame): the transcript still opens and closes with its button
  }
}

export interface Transcript {
  open: boolean
  /**
   * Open it. The DOM is updated before this returns (flushSync), so the caller may focus something
   * inside it while still handling the tap (iOS opens the keyboard only for a focus made during the
   * player's own gesture).
   */
  show: () => void
  hide: () => void
}

/**
 * M16: the phone's full-screen transcript is open or closed. Opening pushes a history entry (same
 * address) so the browser's Back button closes it instead of leaving the game; closing with its
 * own button goes back over that entry. Coming back to the game through that entry (Back from the
 * settings opened in the transcript) opens it again.
 */
export function useTranscript(adventureId: string): Transcript {
  const [open, setOpen] = useState(() => entryIsOpen(adventureId))
  // What the player asked for last, and history.back() calls whose popstate has not arrived yet
  // (a quick close-then-open must not be undone by the late popstate of the close).
  const want = useRef(open)
  const pendingBack = useRef(0)

  useEffect(() => {
    const onPop = () => {
      if (pendingBack.current > 0) {
        pendingBack.current--
        if (want.current && !entryIsOpen(adventureId)) pushOpenEntry(adventureId)
        return
      }
      const next = entryIsOpen(adventureId)
      want.current = next
      setOpen(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [adventureId])

  const show = useCallback(() => {
    want.current = true
    if (!entryIsOpen(adventureId)) pushOpenEntry(adventureId)
    flushSync(() => setOpen(true))
  }, [adventureId])

  const hide = useCallback(() => {
    want.current = false
    setOpen(false)
    if (entryIsOpen(adventureId)) {
      pendingBack.current++
      window.history.back()
    }
  }, [adventureId])

  return { open, show, hide }
}

export interface KeyboardViewport {
  /** Px from the top of the layout viewport to the top of what is visible. */
  top: number
  /** Visible height (above the on-screen keyboard). */
  height: number
}

/** Pure part of useKeyboardViewport: the visible box when it is shorter than the window, else null. */
export function keyboardViewport(vv: { height: number; offsetTop: number; scale?: number } | null | undefined, innerHeight: number): KeyboardViewport | null {
  if (!vv || !(vv.height > 0)) return null
  // Pinch zoom also shrinks the visual viewport: leave that to the browser.
  if ((vv.scale ?? 1) > 1.01) return null
  if (vv.height >= innerHeight - 1 && vv.offsetTop < 1) return null
  return { top: Math.max(0, Math.round(vv.offsetTop)), height: Math.round(vv.height) }
}

/**
 * M16: while `active`, follows the visual viewport, so the transcript can sit above the on-screen
 * keyboard on browsers where the keyboard does not shrink the page (iOS Safari; Android with the
 * default `resizes-visual`). With `interactive-widget=resizes-content` (our viewport meta; Android
 * Chrome honours it) the page itself shrinks and this stays null.
 */
export function useKeyboardViewport(active: boolean): KeyboardViewport | null {
  const [vp, setVp] = useState<KeyboardViewport | null>(null)
  useEffect(() => {
    if (!active) return
    const vv = window.visualViewport
    const update = () => {
      const next = keyboardViewport(window.visualViewport, window.innerHeight)
      setVp((cur) => (cur?.top === next?.top && cur?.height === next?.height ? cur : next))
    }
    update()
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      setVp(null)
    }
  }, [active])
  return active ? vp : null
}
