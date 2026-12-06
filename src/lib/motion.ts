import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

/**
 * Reduced motion = the system setting OR the player's override (M9 setting "Reduce motion:
 * always"). The override is also mirrored to `<html data-motion="reduce">` (DisplayBridge) so the
 * CSS rules in index.css apply.
 */
let forced = false
const overrideListeners = new Set<() => void>()

export function setReducedMotionOverride(on: boolean): void {
  if (forced === on) return
  forced = on
  for (const l of [...overrideListeners]) l()
}

function subscribe(onChange: () => void): () => void {
  overrideListeners.add(onChange)
  const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(QUERY) : null
  mq?.addEventListener?.('change', onChange)
  return () => {
    overrideListeners.delete(onChange)
    mq?.removeEventListener?.('change', onChange)
  }
}

const snapshot = () => forced || (typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(QUERY).matches)

/** True when the player asked for less motion (system or game setting): hit effects and fades are toned down. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}

/** One-off check (event handlers, effects). */
export function prefersReducedMotion(): boolean {
  return snapshot()
}
