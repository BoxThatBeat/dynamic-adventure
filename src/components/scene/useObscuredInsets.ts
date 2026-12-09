import { useLayoutEffect, useState, type RefObject } from 'react'
import { obscuredInsets } from '../../lib/sceneLayout'

/**
 * Px of the scene hidden behind overlays (tablet: translucent header on top, story sheet at the
 * bottom; M16 phone: the notch on top, the Story button at the bottom; desktop: nothing). Re-measured whenever any of the elements resizes.
 */
export function useObscuredInsets(
  scene: RefObject<HTMLElement | null>,
  overlays: RefObject<HTMLElement | null>[],
  /** Re-attach when this changes (the elements mount after a loading screen; M16: the phone layout uses other overlays). */
  mounted: unknown,
): { top: number; bottom: number } {
  const [insets, setInsets] = useState({ top: 0, bottom: 0 })
  useLayoutEffect(() => {
    const measure = () => {
      const el = scene.current
      if (!el) return
      const next = obscuredInsets(
        el.getBoundingClientRect(),
        overlays.map((o) => o.current?.getBoundingClientRect() ?? null),
      )
      setInsets((cur) => (cur.top === next.top && cur.bottom === next.bottom ? cur : next))
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    for (const r of [scene, ...overlays]) if (r.current) ro?.observe(r.current)
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs are stable
  }, [mounted])
  return insets
}
