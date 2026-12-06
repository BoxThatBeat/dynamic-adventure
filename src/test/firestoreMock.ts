import { vi } from 'vitest'

/**
 * Controllable stand-in for `onSnapshot` on single docs. Use with
 *   vi.mock('firebase/firestore', () => firestoreMock.module)
 *   vi.mock('../firebase', () => ({ db: {} }))
 * then `firestoreMock.emit('assets/abc', data)` to push a snapshot.
 */
type Listener = { path: string; next: (snap: unknown) => void; unsub: () => void }

const listeners: Listener[] = []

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
  emit(path: string, data: Record<string, unknown> | null) {
    for (const l of listeners.filter((x) => x.path === path)) l.next({ exists: () => data !== null, data: () => data })
  },
  open(path: string): number {
    return listeners.filter((l) => l.path === path).length
  },
  reset() {
    listeners.length = 0
    firestoreMock.module.onSnapshot.mockClear()
  },
}
