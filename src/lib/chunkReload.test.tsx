import { render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { RELOAD_GUARD_MS, RELOAD_KEY, installPreloadErrorReload, isChunkLoadError, lazyWithReload, reloadForStaleChunk, resetChunkReload, type ReloadEnv } from './chunkReload'

function env(now = 1_000_000): ReloadEnv & { reloads: number; store: Map<string, string>; clock: { now: number } } {
  const store = new Map<string, string>()
  const clock = { now }
  const e = {
    store,
    clock,
    reloads: 0,
    storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    reload: () => {
      e.reloads++
    },
    now: () => clock.now,
  }
  return e
}

afterEach(() => resetChunkReload())

describe('stale chunks after a deploy (M14)', () => {
  it('recognises the browsers’ "chunk is gone" errors, and nothing else', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/EndingFlow-Ex5OZxOQ.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true) // Firefox
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true) // Safari
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/index.css'))).toBe(true)
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
  })

  it('reloads once; a second failure within the guard does not loop', () => {
    const e = env()
    expect(reloadForStaleChunk(e)).toBe(true)
    expect(e.reloads).toBe(1)
    expect(e.store.get(RELOAD_KEY)).toBe(String(e.clock.now))
    // (After the reload the page starts afresh.)
    resetChunkReload()
    e.clock.now += 5_000
    expect(reloadForStaleChunk(e)).toBe(false)
    expect(e.reloads).toBe(1)
    // Much later (another deploy), it may reload again.
    e.clock.now += RELOAD_GUARD_MS
    expect(reloadForStaleChunk(e)).toBe(true)
    expect(e.reloads).toBe(2)
  })

  it('without session storage it never reloads by itself (a loop could not be ruled out)', () => {
    const e = { ...env(), storage: null }
    expect(reloadForStaleChunk(e)).toBe(false)
  })

  it('vite:preloadError reloads once and swallows the error; past the guard it lets it through', () => {
    const e = env()
    const target = new EventTarget()
    const stop = installPreloadErrorReload(target as unknown as Window, e)
    const first = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(e.reloads).toBe(1)
    resetChunkReload()
    const second = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(false)
    stop()
  })

  it('a lazy screen whose chunk is gone: one reload, then a friendly "new version" screen with Reload', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const e = env()
      const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/EndingFlow-old.js'))
      const First = lazyWithReload(gone, e)
      const first = render(
        <ErrorBoundary>
          <Suspense fallback={<p>loading</p>}>
            <First />
          </Suspense>
        </ErrorBoundary>,
      )
      await new Promise((r) => setTimeout(r, 0))
      expect(e.reloads).toBe(1)
      expect(screen.getByText('loading')).toBeInTheDocument() // waits for the reload, no error flash
      first.unmount()

      // The reloaded page fails again within the guard: the error screen, not a loop.
      resetChunkReload()
      const Second = lazyWithReload(gone, e)
      render(
        <ErrorBoundary>
          <Suspense fallback={<p>loading</p>}>
            <Second />
          </Suspense>
        </ErrorBoundary>,
      )
      expect(await screen.findByTestId('update-screen')).toHaveTextContent('A new version is ready')
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
      expect(e.reloads).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })
})
