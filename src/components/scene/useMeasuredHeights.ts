import { useCallback, useEffect, useRef, useState } from 'react'

type RefCallback = (el: HTMLElement | null) => void

/**
 * Heights (px) of elements registered with `ref(id)`, kept up to date with a ResizeObserver.
 * Used to place bubbles whose height depends on their text. Elements start unmeasured
 * (render them hidden until `heights[id]` exists).
 */
export function useMeasuredHeights(): { heights: Record<string, number>; ref: (id: string) => RefCallback } {
  const [heights, setHeights] = useState<Record<string, number>>({})
  const observer = useRef<ResizeObserver | null>(null)
  const idOf = useRef(new WeakMap<Element, string>())
  const elOf = useRef(new Map<string, HTMLElement>())
  const callbacks = useRef(new Map<string, RefCallback>())

  const update = useCallback((id: string, h: number) => setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h })), [])
  useEffect(() => () => observer.current?.disconnect(), [])

  const ref = useCallback(
    (id: string): RefCallback => {
      const existing = callbacks.current.get(id)
      if (existing) return existing
      const cb: RefCallback = (el) => {
        const prev = elOf.current.get(id)
        if (prev && prev !== el) observer.current?.unobserve(prev)
        if (!el) {
          elOf.current.delete(id)
          return
        }
        elOf.current.set(id, el)
        idOf.current.set(el, id)
        if (typeof ResizeObserver === 'undefined') {
          queueMicrotask(() => update(id, Math.ceil(el.getBoundingClientRect().height)))
          return
        }
        observer.current ??= new ResizeObserver((entries) => {
          for (const entry of entries) {
            const key = idOf.current.get(entry.target)
            if (key) update(key, Math.ceil(entry.target.getBoundingClientRect().height))
          }
        })
        observer.current.observe(el)
      }
      callbacks.current.set(id, cb)
      return cb
    },
    [update],
  )
  return { heights, ref }
}
