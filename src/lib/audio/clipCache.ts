import type { SpeakLineRequest } from '@adventure/shared'
import { useSyncExternalStore } from 'react'
import { speakLine } from '../../api'
import type { ClipLookup } from './speechQueue'

/**
 * One `speakLine` lookup per line, shared by the scene gate and the voice reader (M10): the gate
 * asks for the opening line's clip while the new scene loads, and the reader then plays it the
 * moment the scene is revealed, without asking again. A URL stays cached for the session (clips
 * are immutable); a limit or failure is remembered only as "settled" (a later play may ask again).
 */

export function clipKey(req: SpeakLineRequest): string {
  return req.kind === 'line' ? `${req.adventureId}:${req.n}:${req.characterId}` : `${req.adventureId}:${req.n}:narration`
}

function lookupFrom(res: Awaited<ReturnType<typeof speakLine>>): ClipLookup {
  if (res.status === 'ready' && res.url) return { kind: 'url', url: res.url }
  if (res.status === 'daily_limit') return { kind: 'limit', resetsAtMs: res.resetsAtMs }
  return { kind: 'none' }
}

const MAX = 64
const lookups = new Map<string, Promise<ClipLookup>>()
const settled = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function notify(): void {
  version++
  for (const l of [...listeners]) l()
}

/** The clip for a line: cached while a URL, otherwise asked again next time. Never rejects. */
export function lookupClip(req: SpeakLineRequest): Promise<ClipLookup> {
  const key = clipKey(req)
  const cached = lookups.get(key)
  if (cached) return cached
  const p = speakLine(req)
    .then(lookupFrom)
    .catch((): ClipLookup => ({ kind: 'none' }))
    .then((clip) => {
      if (clip.kind !== 'url') lookups.delete(key)
      settled.add(key)
      notify()
      return clip
    })
  lookups.set(key, p)
  while (lookups.size > MAX) lookups.delete(lookups.keys().next().value!)
  return p
}

/** The lookup for this line has finished (whatever its answer). */
export function clipSettled(key: string): boolean {
  return settled.has(key)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller when any lookup finishes. */
export function useClipVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version)
}

/** Tests: forget everything. */
export function resetClipCache(): void {
  lookups.clear()
  settled.clear()
  notify()
}
