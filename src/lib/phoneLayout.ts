import { useSyncExternalStore } from 'react'

/**
 * M16: the one place that decides whether the game screen uses the phone layout (the scene fills
 * the screen, everything else lives in a full-screen transcript that slides up from a button).
 * Tablets and desktops keep the two-column / story-sheet layout.
 *
 * A screen is "obviously a phone" when
 *  - the window is narrower than PHONE_MAX_WIDTH (any phone held upright, or a very narrow window), or
 *  - it is held sideways (wider than tall), the main pointer is a finger (coarse), and the device's
 *    screen is at most PHONE_MAX_SHORT_SIDE on its short side (phones in landscape; tablets are
 *    744 px or more).
 *
 * The short side is read from the device's screen, not the window, so an on-screen keyboard that
 * shrinks the window (Android with `interactive-widget=resizes-content`) never flips a tablet
 * into the phone layout while the player types.
 */
export const PHONE_MAX_WIDTH = 640
export const PHONE_MAX_SHORT_SIDE = 500

export interface ViewportInfo {
  /** Window (layout viewport) size in CSS px. */
  width: number
  height: number
  /** Short side of the device screen in CSS px (0 / undefined when unknown: the window height is used). */
  screenShort?: number
  /** The primary pointer is coarse (a finger). */
  coarse: boolean
}

export function isPhoneViewport({ width, height, screenShort, coarse }: ViewportInfo): boolean {
  if (!(width > 0) || !(height > 0)) return false
  if (width < PHONE_MAX_WIDTH) return true
  const short = screenShort && screenShort > 0 ? screenShort : height
  return coarse && width > height && short <= PHONE_MAX_SHORT_SIDE
}

const COARSE = '(pointer: coarse)'

function readViewport(): ViewportInfo {
  const scr = window.screen
  const screenShort = scr && scr.width > 0 && scr.height > 0 ? Math.min(scr.width, scr.height) : 0
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    screenShort,
    coarse: typeof window.matchMedia === 'function' && window.matchMedia(COARSE).matches,
  }
}

function snapshot(): boolean {
  return typeof window !== 'undefined' && isPhoneViewport(readViewport())
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  window.addEventListener('orientationchange', onChange)
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia(COARSE) : null
  mq?.addEventListener?.('change', onChange)
  return () => {
    window.removeEventListener('resize', onChange)
    window.removeEventListener('orientationchange', onChange)
    mq?.removeEventListener?.('change', onChange)
  }
}

/** True while the game screen should use the phone layout (follows resizes and rotation). */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
