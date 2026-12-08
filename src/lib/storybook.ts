import { BACKGROUND_ASPECT_VALUE, type Orientation, type StorybookPictures } from '@adventure/shared'
import type { AssetView } from '../hooks/useAsset'
import type { DecodeState } from './preload'

/**
 * Pictures in the storybook (M15). Each passage's place has background asset ids per orientation,
 * newest first (the final scarred state, then earlier links). The book shows the first one that is
 * ready, in the orientation the reader is using; if that orientation was never drawn or none of
 * its links is ready, the other orientation's picture is shown whole at its own shape (on a phone a
 * wide picture simply sits full width, nothing cropped); if neither has one, the passage stands
 * without a picture. The storybook never asks for a picture to be drawn, and never waits for one
 * that is still being drawn: it only waits for the asset docs to be read.
 */

export interface PictureCandidate {
  id: string
  orientation: Orientation
}

export type PictureChoice =
  /** An asset doc of a preferred candidate is still being read. */
  | { status: 'resolving' }
  /** No usable picture: the passage stands alone. */
  | { status: 'none' }
  | { status: 'ready'; assetId: string; url: string; width: number; height: number; orientation: Orientation }

/** How many of the book's first pictures must be decoded before it opens (the rest load as you scroll). */
export const STORYBOOK_FIRST_PICTURES = 2

/** Longest wait for those pictures before the book opens anyway (a stuck read or decode). */
export const STORYBOOK_REVEAL_TIMEOUT_MS = 20_000

export function pictureCandidates(pictures: StorybookPictures, orientation: Orientation): PictureCandidate[] {
  const other: Orientation = orientation === 'portrait' ? 'landscape' : 'portrait'
  return [...pictures[orientation].map((id) => ({ id, orientation })), ...pictures[other].map((id) => ({ id, orientation: other }))]
}

/** The first ready candidate; `resolving` while a candidate before it has not been read yet. */
export function choosePicture(candidates: readonly PictureCandidate[], views: ReadonlyMap<string, AssetView>): PictureChoice {
  for (const c of candidates) {
    const view = views.get(c.id)
    if (!view || view.status === 'loading') return { status: 'resolving' }
    if (view.status === 'ready' && view.doc.file) {
      const f = view.doc.file
      return { status: 'ready', assetId: c.id, url: f.url, width: f.width, height: f.height, orientation: c.orientation }
    }
    // pending / generating / waiting / failed / deferred / missing: not drawn (yet); try the next.
  }
  return { status: 'none' }
}

/** Width ÷ height of a chosen picture (its file's own shape; the nominal shape if unknown). */
export function pictureAspect(choice: Extract<PictureChoice, { status: 'ready' }>): number {
  return choice.width > 0 && choice.height > 0 ? choice.width / choice.height : BACKGROUND_ASPECT_VALUE[choice.orientation]
}

/**
 * The book opens complete (M14: never half-loaded): every passage's picture has been chosen (so
 * every frame's size is known and nothing moves later), and the first STORYBOOK_FIRST_PICTURES
 * pictures are decoded (or failed to load: a broken file never holds the book).
 */
export function bookReady(choices: readonly PictureChoice[], decode: (url: string) => DecodeState | undefined, first = STORYBOOK_FIRST_PICTURES): boolean {
  if (choices.some((c) => c.status === 'resolving')) return false
  return choices
    .flatMap((c) => (c.status === 'ready' ? [c.url] : []))
    .slice(0, first)
    .every((url) => {
      const d = decode(url)
      return d === 'decoded' || d === 'error'
    })
}

const ROMAN: [number, string][] = [
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
]

/** Chapter numbers as roman numerals (1–89). */
export function roman(n: number): string {
  let out = ''
  let rest = Math.max(1, Math.floor(n))
  for (const [value, letters] of ROMAN) {
    while (rest >= value) {
      out += letters
      rest -= value
    }
  }
  return out
}
