import type { Orientation } from '@adventure/shared'
import { useEffect, useState } from 'react'

/** Orientation class sent with every request: portrait for tall screens, landscape otherwise. */
export function currentOrientation(): Orientation {
  if (typeof window === 'undefined') return 'portrait'
  return window.innerHeight >= window.innerWidth ? 'portrait' : 'landscape'
}

export function useOrientation(): Orientation {
  const [orientation, setOrientation] = useState<Orientation>(currentOrientation)
  useEffect(() => {
    const update = () => setOrientation(currentOrientation())
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
    }
  }, [])
  return orientation
}
