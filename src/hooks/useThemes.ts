import { ThemeDocSchema, type ThemeDoc } from '@adventure/shared'
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { listenMediaDoc } from './mediaDoc'
import { useMediaScope } from './mediaScopeContext'

/**
 * Theme docs (M9; M17: `adventures/{adv}/themes/{id}` of the adventure in scope, an old save's
 * may still be the global `themes/{id}`, see listenMediaDoc) for characters whose theme is being generated. Listeners are
 * shared like useAsset's: one per id however many components ask (M10: the scene gate waits for a
 * theme while the theme player waits for its URL), closed once the theme is ready (ready themes
 * never change) or when nobody asks any more. Characters whose stored `themeSongUrl` is already
 * set need no listener.
 */

export interface ThemeView {
  /** loading: no snapshot yet; missing: no doc (or unreadable): treat as "no theme". */
  status: 'loading' | 'missing' | ThemeDoc['status']
  url: string | null
}

const LOADING: ThemeView = { status: 'loading', url: null }
const MISSING: ThemeView = { status: 'missing', url: null }

interface Entry {
  view: ThemeView
  listeners: Set<() => void>
  unsubscribe: (() => void) | null
}

const entries = new Map<string, Entry>()

function entryFor(id: string): Entry {
  let e = entries.get(id)
  if (!e) {
    e = { view: LOADING, listeners: new Set(), unsubscribe: null }
    entries.set(id, e)
  }
  return e
}

function publish(e: Entry, view: ThemeView): void {
  e.view = view
  for (const l of [...e.listeners]) l()
}

function stop(e: Entry): void {
  const unsub = e.unsubscribe
  e.unsubscribe = null
  unsub?.()
}

function subscribe(key: string, listener: () => void): () => void {
  const e = entryFor(key)
  e.listeners.add(listener)
  if (!e.unsubscribe && e.view.status !== 'ready') {
    const [adventureId, id] = key.split('/') as [string, string]
    e.unsubscribe = listenMediaDoc(
      'themes',
      adventureId,
      id,
      (snap) => {
        const parsed = ThemeDocSchema.safeParse(snap.data())
        if (!parsed.success) return publish(e, MISSING)
        const url = parsed.data.status === 'ready' ? (parsed.data.file?.url ?? null) : null
        publish(e, { status: parsed.data.status === 'ready' && !url ? 'failed' : parsed.data.status, url })
        if (parsed.data.status === 'ready') stop(e)
      },
      (err) => {
        console.warn('theme listener failed', id, err)
        stop(e)
        publish(e, MISSING)
      },
    )
  }
  return () => {
    e.listeners.delete(listener)
    if (e.listeners.size === 0) stop(e)
  }
}

/** Live views of several theme docs, keyed by id (the object only changes when a view does). */
export function useThemeViews(ids: readonly string[]): Record<string, ThemeView> {
  const scope = useMediaScope()
  const key = scope ? [...new Set(ids)].sort().join(',') : ''
  const sub = useCallback(
    (listener: () => void) => {
      const unsubs = key ? key.split(',').map((id) => subscribe(`${scope}/${id}`, listener)) : []
      return () => unsubs.forEach((u) => u())
    },
    [key, scope],
  )
  const cache = useRef<Record<string, ThemeView>>({})
  const snapshot = useCallback(() => {
    const next: Record<string, ThemeView> = {}
    for (const id of key ? key.split(',') : []) next[id] = entryFor(`${scope}/${id}`).view
    const prev = cache.current
    const same = Object.keys(prev).length === Object.keys(next).length && Object.entries(next).every(([id, v]) => prev[id] === v)
    if (same) return prev
    cache.current = next
    return next
  }, [key, scope])
  return useSyncExternalStore(sub, snapshot)
}

/** Theme URLs of the ready ones (id → URL). */
export function useThemeUrls(ids: readonly string[]): Record<string, string> {
  const views = useThemeViews(ids)
  return useMemo(() => Object.fromEntries(Object.entries(views).flatMap(([id, v]) => (v.url ? [[id, v.url]] : []))), [views])
}

/** A theme the scene no longer needs to wait for: ready, failed, or there is none. */
export function themeSettled(view: ThemeView | undefined): boolean {
  return !view || view.status === 'ready' || view.status === 'failed' || view.status === 'missing'
}

/** Tests: forget every cached theme and close listeners. */
export function resetThemeCache(): void {
  for (const e of entries.values()) stop(e)
  entries.clear()
}
