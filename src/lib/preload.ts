import { useSyncExternalStore } from 'react'

/**
 * Images decoded in the browser before they are shown (M10). A scene is revealed only when its
 * pictures are really ready to paint, not merely `status: ready` in Firestore: each URL is
 * fetched and decoded off screen once (`HTMLImageElement.decode()`), and the result is shared by
 * every component (the scene gate waits for it; CrossfadeImage and ItemIcon then show such a
 * picture at once, without a placeholder frame). A picture that cannot be fetched or decoded
 * counts as settled too ('error'): a broken file must never hold the game.
 */

export type DecodeState = 'pending' | 'decoded' | 'error'

type Decoder = (url: string) => Promise<void>

const states = new Map<string, DecodeState>()
/**
 * The newest decoded images stay referenced, so the browser keeps their bitmaps while the scene
 * that needs them is revealed (a scene is one background, a few sprites and the hotbar icons).
 */
const KEEP = 24
const kept = new Map<string, HTMLImageElement>()
const listeners = new Set<() => void>()
let version = 0

function notify(): void {
  version++
  for (const l of [...listeners]) l()
}

function keep(url: string, img: HTMLImageElement): void {
  kept.delete(url)
  kept.set(url, img)
  while (kept.size > KEEP) kept.delete(kept.keys().next().value!)
}

function browserDecode(url: string): Promise<void> {
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  keep(url, img)
  if (typeof img.decode === 'function') return img.decode()
  return new Promise((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(`could not load ${url}`))
  })
}

let decoder: Decoder = browserDecode

/** Tests: replace the browser decoder (jsdom loads no images). null restores the real one. */
export function setImageDecoder(d: Decoder | null): void {
  decoder = d ?? browserDecode
}

/** Start fetching and decoding `url` (once per URL per session). */
export function requestDecode(url: string): void {
  if (states.has(url)) return
  states.set(url, 'pending')
  notify()
  let done: Promise<void>
  try {
    done = decoder(url)
  } catch (err) {
    done = Promise.reject(err)
  }
  done.then(
    () => {
      states.set(url, 'decoded')
      notify()
    },
    () => {
      states.set(url, 'error')
      notify()
    },
  )
}

export function decodeState(url: string): DecodeState | undefined {
  return states.get(url)
}

/** Decoded and ready to paint at once. */
export function isDecoded(url: string | null | undefined): boolean {
  return !!url && states.get(url) === 'decoded'
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller whenever any decode finishes (read states with decodeState). */
export function useDecodeVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version)
}

/** Tests: forget everything. */
export function resetDecodes(): void {
  states.clear()
  kept.clear()
  notify()
}
