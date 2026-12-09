import { AssetDocSchema, type AssetDoc } from '@adventure/shared'
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { listenMediaDoc } from './mediaDoc'
import { useMediaScope } from './mediaScopeContext'

/**
 * Live view of one picture of the adventure in scope (M17: `adventures/{adv}/assets/{id}`; an
 * old save's pictures may still be the global `assets/{id}`, see listenMediaDoc). Listeners are
 * shared: any number of components showing the same picture of the same adventure open one
 * listener. A `ready` asset never changes again (its files are immutable), so its listener closes
 * as soon as it is ready and the doc stays cached for the session. Pending/failed assets stop
 * listening when the last component unmounts. Outside a MediaScope nothing is read ('none').
 */

export type AssetView =
  /** No id yet (the engine has not asked for this image). */
  | { status: 'none'; doc: null }
  /** Waiting for the first snapshot. */
  | { status: 'loading'; doc: null }
  /** Doc exists with this status. */
  | { status: AssetDoc['status']; doc: AssetDoc }
  /** No doc (yet) or it could not be read. */
  | { status: 'missing'; doc: null }

const NONE: AssetView = { status: 'none', doc: null }
const LOADING: AssetView = { status: 'loading', doc: null }
const MISSING: AssetView = { status: 'missing', doc: null }

interface Entry {
  view: AssetView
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

function publish(e: Entry, view: AssetView): void {
  e.view = view
  for (const l of [...e.listeners]) l()
}

/** Cache key: the adventure and the asset id (the same id in two adventures is two pictures). */
const keyOf = (adventureId: string, id: string) => `${adventureId}/${id}`

function startListening(key: string, e: Entry): void {
  if (e.unsubscribe || e.view.status === 'ready') return
  const [adventureId, id] = key.split('/') as [string, string]
  e.unsubscribe = listenMediaDoc(
    'assets',
    adventureId,
    id,
    (snap) => {
      if (!snap.exists()) return publish(e, MISSING)
      const parsed = AssetDocSchema.safeParse(snap.data())
      if (!parsed.success) return publish(e, MISSING)
      publish(e, { status: parsed.data.status, doc: parsed.data })
      if (parsed.data.status === 'ready') stopListening(e)
    },
    (err) => {
      console.warn('asset listener failed', id, err)
      stopListening(e)
      publish(e, MISSING)
    },
  )
}

function stopListening(e: Entry): void {
  const unsub = e.unsubscribe
  e.unsubscribe = null
  unsub?.()
}

function subscribe(key: string, listener: () => void): () => void {
  const e = entryFor(key)
  e.listeners.add(listener)
  startListening(key, e)
  return () => {
    e.listeners.delete(listener)
    if (e.listeners.size === 0) stopListening(e)
  }
}

const noopSubscribe = () => () => {}

export function useAsset(id: string | null | undefined): AssetView {
  const scope = useMediaScope()
  const key = id && scope ? keyOf(scope, id) : null
  // Stable per key, so re-renders never re-open the listener.
  const sub = useCallback((listener: () => void) => (key ? subscribe(key, listener) : noopSubscribe()), [key])
  const snapshot = useCallback(() => (key ? entryFor(key).view : NONE), [key])
  return useSyncExternalStore(sub, snapshot)
}

/**
 * Several assets at once (fixed or changing list; nulls allowed). One shared listener per id,
 * like useAsset. Returns views in the same order; the array identity only changes when a view does.
 */
export function useAssets(ids: readonly (string | null | undefined)[]): AssetView[] {
  const scope = useMediaScope()
  const key = ids.map((id) => (id && scope ? keyOf(scope, id) : '')).join('|')
  const sub = useCallback(
    (listener: () => void) => {
      const unsubs = key
        .split('|')
        .filter(Boolean)
        .map((id) => subscribe(id, listener))
      return () => unsubs.forEach((u) => u())
    },
    [key],
  )
  const cache = useRef<AssetView[]>([])
  const snapshot = useCallback(() => {
    const next = key.split('|').map((id) => (id ? entryFor(id).view : NONE))
    const prev = cache.current
    if (prev.length === next.length && prev.every((v, i) => v === next[i])) return prev
    cache.current = next
    return next
  }, [key])
  return useSyncExternalStore(sub, snapshot)
}

/** Test hook: forget every cached asset and close listeners. */
export function resetAssetCache(): void {
  for (const e of entries.values()) stopListening(e)
  entries.clear()
}

/** Number of open Firestore listeners (tests / debugging). */
export function openAssetListeners(): number {
  let n = 0
  for (const e of entries.values()) if (e.unsubscribe) n++
  return n
}
