import type { SpeechLine } from './dialogue'

/**
 * Placement maths for speech bubbles and character cards drawn over the scene (M4). Pure, in px
 * relative to the scene box. A bubble sits above the speaker's head with its tail pointing at it,
 * is kept inside the visible part of the scene (below the phone header, above the story sheet),
 * and bubbles of several speakers are pushed apart so they do not overlap.
 */

export interface BubbleBounds {
  /** Scene box size. */
  width: number
  height: number
  /** Px covered at the top (translucent header) and bottom (phone story sheet). */
  top: number
  bottom: number
}

export interface BubbleRequest {
  id: string
  /** Point the tail aims at (speaker's head), px. */
  anchor: { x: number; y: number }
  /**
   * Fallback (M10, taller sprites): where the bubble may hang from, tail up, when there is no room
   * above the head (below the speaker's face, so the face stays visible). Omit to cover the head instead.
   */
  below?: { x: number; y: number }
  width: number
  height: number
}

export interface PlacedBubble {
  id: string
  left: number
  top: number
  width: number
  height: number
  /** Tail x relative to the bubble's left edge; null when the bubble had to cover the head (no tail). */
  tailX: number | null
  /** Edge the tail sticks out of: bottom (bubble above the head) or top (hanging below the face). */
  tailEdge: 'bottom' | 'top'
}

export const BUBBLE_MARGIN = 8
/** Space between the bubble and the head (room for the tail). */
export const BUBBLE_GAP = 12
const TAIL_INSET = 16

/** Lines longer than this (characters) get a wider bubble, so the whole text stays short (M14). */
export const LONG_LINE_CHARS = 140

/**
 * Width for each of `count` open bubbles on a scene `sceneWidth` px wide: side by side when
 * possible, never narrower than 150 px or wider than 300 (phones) / 340 px. M14: the whole line is
 * always shown, so a single long line (over LONG_LINE_CHARS) may use the scene's width (phones)
 * or 440 px, which keeps the bubble from growing too tall.
 */
export function bubbleWidth(count: number, sceneWidth: number, longestChars = 0): number {
  const n = Math.max(1, count)
  const long = n === 1 && longestChars > LONG_LINE_CHARS
  const max = sceneWidth < 640 ? (long ? sceneWidth : 300) : long ? 440 : 340
  const share = (sceneWidth - BUBBLE_MARGIN * (n + 1)) / n
  return Math.max(0, Math.min(Math.max(share, 150), max, sceneWidth - 2 * BUBBLE_MARGIN))
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

function overlaps(a: PlacedBubble, b: PlacedBubble, pad: number): boolean {
  return a.left < b.left + b.width + pad && b.left < a.left + a.width + pad && a.top < b.top + b.height + pad && b.top < a.top + a.height + pad
}

function withTail(b: PlacedBubble, r: BubbleRequest): PlacedBubble {
  if (b.tailEdge === 'top' && r.below) {
    const clear = b.top >= r.below.y + 4
    return { ...b, tailX: clear ? clamp(r.below.x - b.left, TAIL_INSET, b.width - TAIL_INSET) : null }
  }
  const clear = b.top + b.height <= r.anchor.y - 4
  const tailX = clamp(r.anchor.x - b.left, TAIL_INSET, b.width - TAIL_INSET)
  return { ...b, tailX: clear ? tailX : null, tailEdge: 'bottom' }
}

/** Place bubbles (in request order = priority when space runs out). */
export function placeBubbles(requests: readonly BubbleRequest[], bounds: BubbleBounds): PlacedBubble[] {
  const m = BUBBLE_MARGIN
  const minTop = bounds.top + m
  const maxBottom = bounds.height - bounds.bottom - m
  const placed = requests.map((r): PlacedBubble => {
    const width = Math.min(r.width, Math.max(0, bounds.width - 2 * m))
    const above = r.anchor.y - BUBBLE_GAP - r.height
    // No room above the head (tall sprite under a phone header): hang below the face, tail up,
    // when that fits above the story sheet; otherwise cover the head as before.
    const hang = above < minTop && !!r.below && r.below.y + BUBBLE_GAP + r.height <= maxBottom
    const x = hang ? r.below!.x : r.anchor.x
    const left = clamp(x - width / 2, m, bounds.width - m - width)
    const top = hang ? Math.max(minTop, r.below!.y + BUBBLE_GAP) : clamp(above, minTop, maxBottom - r.height)
    return { id: r.id, left, top, width, height: r.height, tailX: null, tailEdge: hang ? 'top' : 'bottom' }
  })

  // Push horizontally overlapping bubbles apart: left-to-right, then back from the right edge.
  const order = placed.map((_, i) => i).sort((a, b) => placed[a]!.left - placed[b]!.left || a - b)
  for (let k = 1; k < order.length; k++) {
    const prev = placed[order[k - 1]!]!
    const cur = placed[order[k]!]!
    if (overlaps(prev, cur, m / 2)) cur.left = prev.left + prev.width + m / 2
  }
  for (let k = order.length - 1; k >= 0; k--) {
    const cur = placed[order[k]!]!
    const next = k + 1 < order.length ? placed[order[k + 1]!]! : null
    const limit = next && overlaps(cur, next, m / 2) ? next.left - m / 2 : bounds.width - m
    if (cur.left + cur.width > limit) cur.left = Math.max(m, limit - cur.width)
  }
  // Still overlapping (too many or too wide): stack later ones above (or below) earlier ones.
  for (let i = 0; i < placed.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = placed[j]!
      const b = placed[i]!
      if (!overlaps(a, b, 2)) continue
      const above = a.top - b.height - m / 2
      b.top = above >= minTop ? above : Math.min(a.top + a.height + m / 2, Math.max(minTop, maxBottom - b.height))
    }
  }
  return placed.map((b, i) => withTail(b, requests[i]!))
}

/**
 * How many bubbles are open at once; any further speakers of the same entry show as name chips
 * over their heads. M14: three on phones too (was two), so three characters speaking in one turn
 * all show their words in full.
 */
export function maxOpenBubbles(_sceneWidth: number): number {
  return 3
}

/** Which lines get a full bubble: the latest ones, plus the one the player opened. */
export function openLines(lines: readonly SpeechLine[], max: number, pinned: string | null): Set<string> {
  const open = lines.slice(-max).map((l) => l.key)
  if (pinned && !open.includes(pinned) && lines.some((l) => l.key === pinned)) open.splice(0, 1, pinned)
  return new Set(open)
}
