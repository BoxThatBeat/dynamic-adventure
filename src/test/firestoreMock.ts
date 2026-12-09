import { vi } from 'vitest'

/**
 * Controllable stand-in for `onSnapshot` on single docs. Use with
 *   vi.mock('firebase/firestore', () => firestoreMock.module)
 *   vi.mock('../firebase', () => ({ db: {} }))
 * then `firestoreMock.emit('assets/abc', data)` to push a snapshot.
 */
type Listener = { path: string; next: (snap: unknown) => void; unsub: () => void }

const listeners: Listener[] = []

const SHORT_MEDIA = /^(assets|themes)\/[^/]+$/
const matches = (listenerPath: string, path: string) =>
  listenerPath === path || (SHORT_MEDIA.test(path) && /^adventures\/[^/]+\//.test(listenerPath) && listenerPath.split('/').slice(2).join('/') === path)

export const firestoreMock = {
  listeners,
  module: {
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    onSnapshot: vi.fn<(ref: { path: string }, next: (snap: unknown) => void) => () => void>((ref, next) => {
      const l: Listener = { path: ref.path, next, unsub: () => void listeners.splice(listeners.indexOf(l), 1) }
      listeners.push(l)
      return l.unsub
    }),
  },
  /**
   * Push a snapshot to the listeners of `path`. A short media path (`assets/x`, `themes/x`) also
   * reaches every adventure's own doc of that id (`adventures/{any}/assets/x`, M17), and listeners
   * opened while delivering (the legacy fallback opened when an adventure has no doc of its own)
   * get the same snapshot.
   */
  emit(path: string, data: Record<string, unknown> | null) {
    const done = new Set<Listener>()
    for (;;) {
      const next = listeners.filter((x) => !done.has(x) && matches(x.path, path))
      if (!next.length) return
      for (const l of next) {
        done.add(l)
        l.next({ exists: () => data !== null, data: () => data })
      }
    }
  },
  open(path: string): number {
    return listeners.filter((l) => matches(l.path, path)).length
  },
  reset() {
    listeners.length = 0
    firestoreMock.module.onSnapshot.mockClear()
  },
}
