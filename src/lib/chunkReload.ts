import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/**
 * Stale code after a deploy (M14). A tab opened before a deploy still runs the old `index-*.js`,
 * which names chunks (e.g. `EndingFlow-<hash>.js`) that the new deploy no longer serves, so a lazy
 * screen fails with "Failed to fetch dynamically imported module". The cure is a fresh page
 * (index.html is served no-cache, so a reload gets the new build): this module reloads ONCE by
 * itself, and a sessionStorage timestamp stops reload loops; if the chunk still cannot be loaded
 * the error reaches the ErrorBoundary, which shows a friendly "Reload" screen for it.
 */

/** A second automatic reload within this long of the last one is not attempted (ms). */
export const RELOAD_GUARD_MS = 60_000
export const RELOAD_KEY = 'fyoa.chunkReloadAt'

const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading (?:CSS )?chunk [\w-]+ failed|'text\/html' is not a valid JavaScript MIME type/i

/** Does this error say a code chunk could not be loaded (stale deploy, offline)? */
export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false
  const message = err instanceof Error ? `${err.name}: ${err.message}` : typeof err === 'string' ? err : String((err as { message?: unknown }).message ?? '')
  return CHUNK_ERROR.test(message)
}

export interface ReloadEnv {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null
  reload: () => void
  now: () => number
}

function browserEnv(): ReloadEnv {
  let storage: ReloadEnv['storage'] = null
  try {
    storage = window.sessionStorage
  } catch {
    storage = null
  }
  return { storage, reload: () => window.location.reload(), now: () => Date.now() }
}

let reloading = false

/** A reload was started on this page (a second failure meanwhile should just wait for it). */
export function isReloading(): boolean {
  return reloading
}

/** Tests only. */
export function resetChunkReload(): void {
  reloading = false
}

/**
 * Reload the page once for a stale chunk. Returns true when a reload was started, false when one
 * was already tried recently (or storage is unavailable, so a loop could not be ruled out): the
 * caller then shows the error instead.
 */
export function reloadForStaleChunk(env: ReloadEnv = browserEnv()): boolean {
  if (reloading) return true
  if (!env.storage) return false
  try {
    const last = Number(env.storage.getItem(RELOAD_KEY) ?? 0)
    if (Number.isFinite(last) && last > 0 && env.now() - last < RELOAD_GUARD_MS) return false
    env.storage.setItem(RELOAD_KEY, String(env.now()))
  } catch {
    return false
  }
  reloading = true
  env.reload()
  return true
}

/** A promise that never settles: the page is reloading, nothing should render meanwhile. */
const never = <T,>() => new Promise<T>(() => {})

/** `React.lazy` that reloads once when its chunk is gone (see the module comment). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- React.lazy's own constraint
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>, env?: ReloadEnv): LazyExoticComponent<T> {
  return lazy(() =>
    factory().catch((err: unknown) => {
      if (isChunkLoadError(err) && reloadForStaleChunk(env)) return never<{ default: T }>()
      throw err
    }),
  )
}

/**
 * Vite's own signal (`vite:preloadError`) for a failed preload of a lazy chunk's dependencies:
 * reload once instead of failing; past the guard, let the import fail into the ErrorBoundary.
 */
export function installPreloadErrorReload(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window, env?: ReloadEnv): () => void {
  const onError = (event: Event) => {
    if (reloadForStaleChunk(env)) event.preventDefault()
  }
  target.addEventListener('vite:preloadError', onError)
  return () => target.removeEventListener('vite:preloadError', onError)
}
