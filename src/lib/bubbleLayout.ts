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
}

export const BUBBLE_MARGIN = 8
/** Space between the bubble and the head (room for the tail). */
export const BUBBLE_GAP = 12
const TAIL_INSET = 16

/**
 * Width for each of `count` open bubbles on a scene `sceneWidth` px wide: side by side when
 * possible, never narrower than 150 px or wider than 300 (phones) / 340 px.
 */
export function bubbleWidth(count: number, sceneWidth: number): number {
  const n = Math.max(1, count)
  const max = sceneWidth < 640 ? 300 : 340
  const share = (sceneWidth - BUBBLE_MARGIN * (n + 1)) / n
  return Math.max(0, Math.min(Math.max(share, 150), max, sceneWidth - 2 * BUBBLE_MARGIN))
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

function overlaps(a: PlacedBubble, b: PlacedBubble, pad: number): boolean {
  return a.left < b.left + b.width + pad && b.left < a.left + a.width + pad && a.top < b.top + b.height + pad && b.top < a.top + a.height + pad
}

function withTail(b: PlacedBubble, anchor: { x: number; y: number }): PlacedBubble {
  const clear = b.top + b.height <= anchor.y - 4
  const tailX = clamp(anchor.x - b.left, TAIL_INSET, b.width - TAIL_INSET)
  return { ...b, tailX: clear ? tailX : null }
}

/** Place bubbles (in request order = priority when space runs out). */
export function placeBubbles(requests: readonly BubbleRequest[], bounds: BubbleBounds): PlacedBubble[] {
  const m = BUBBLE_MARGIN
  const minTop = bounds.top + m
  const maxBottom = bounds.height - bounds.bottom - m
  const placed = requests.map((r) => {
    const width = Math.min(r.width, Math.max(0, bounds.width - 2 * m))
    const left = clamp(r.anchor.x - width / 2, m, bounds.width - m - width)
    const top = clamp(r.anchor.y - BUBBLE_GAP - r.height, minTop, maxBottom - r.height)
    return { id: r.id, left, top, width, height: r.height, tailX: null as number | null }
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
  return placed.map((b, i) => withTail(b, requests[i]!.anchor))
}

/** How many bubbles are open at once; the rest show as name chips over their speakers. */
export function maxOpenBubbles(sceneWidth: number): number {
  return sceneWidth < 640 ? 2 : 3
}

/** Which lines get a full bubble: the latest ones, plus the one the player opened or expanded. */
export function openLines(lines: readonly SpeechLine[], max: number, pinned: string | null, expanded: string | null): Set<string> {
  if (expanded && lines.some((l) => l.key === expanded)) return new Set([expanded])
  const open = lines.slice(-max).map((l) => l.key)
  if (pinned && !open.includes(pinned) && lines.some((l) => l.key === pinned)) open.splice(0, 1, pinned)
  return new Set(open)
}
