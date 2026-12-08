import type { StorybookView } from '@adventure/shared'
import { useCallback, useEffect, useState } from 'react'
import { getStorybook } from '../api'
import { toCallError, type CallError } from '../lib/errors'

/**
 * The storybook of a finished adventure (M15), from the getStorybook callable. One request per
 * adventure at a time (a remount or a second component shares it) and a written book is kept for
 * the session, so opening it again is instant and never touches the rate limit. A failure is
 * forgotten so Try again asks afresh.
 */

export type StorybookState =
  | { status: 'loading'; book: null; error: null }
  | { status: 'ready'; book: StorybookView; error: null }
  | { status: 'error'; book: null; error: CallError }

const requests = new Map<string, Promise<StorybookView>>()

export function loadStorybook(adventureId: string): Promise<StorybookView> {
  let p = requests.get(adventureId)
  if (!p) {
    p = getStorybook({ adventureId }).then((res) => res.storybook)
    p.catch(() => requests.delete(adventureId))
    requests.set(adventureId, p)
  }
  return p
}

/** Tests: forget every stored book. */
export function resetStorybooks(): void {
  requests.clear()
}

export function useStorybook(adventureId: string): StorybookState & { retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; book: StorybookView | null; error: CallError | null } | null>(null)
  const key = `${adventureId}:${attempt}`
  useEffect(() => {
    let live = true
    loadStorybook(adventureId).then(
      (book) => live && setResult({ key, book, error: null }),
      (err: unknown) => live && setResult({ key, book: null, error: toCallError(err) }),
    )
    return () => {
      live = false
    }
  }, [adventureId, key])
  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  if (!result || result.key !== key) return { status: 'loading', book: null, error: null, retry }
  if (result.book) return { status: 'ready', book: result.book, error: null, retry }
  return { status: 'error', book: null, error: result.error!, retry }
}
