import { SPRITE_FACE_DEPTH } from '@adventure/shared'
import { useState } from 'react'
import { BUBBLE_GAP, BUBBLE_MARGIN, bubbleWidth, maxOpenBubbles, openLines, placeBubbles, type BubbleRequest } from '../../lib/bubbleLayout'
import type { SpeechLine } from '../../lib/dialogue'
import { useMeasuredHeights } from './useMeasuredHeights'
import { useSceneGeometry } from './sceneGeometry'

/** Bubble height without its text lines: name row (40 px buttons) and padding. */
const BUBBLE_CHROME = 56

interface Props {
  /** Lines of characters standing in this room (in speaking order). */
  lines: SpeechLine[]
  /** Slot id of each speaking character. */
  slotOf: Record<string, string>
  /** Px of the scene covered by the header (top) and the phone story sheet (bottom). */
  insets: { top: number; bottom: number }
  onReply: (characterId: string) => void
  onDismiss: (key: string) => void
  /** Px to lift every anchor above the head (M6: clears the enemy HP plates in a fight). */
  headLift?: number
  /** Character voices (M8): play/stop per bubble. Absent when voices are off. */
  voice?: { playingKey: string | null; onPlay: (line: SpeechLine) => void; onStop: () => void }
}

/**
 * Speech bubbles (M4): plain HTML over the scene, each above its speaker's head (slotBox().head
 * for the orientation actually shown), kept clear of the header and the phone story sheet and
 * pushed apart when several characters speak. Long lines are clamped to three lines (tap to
 * read all); each bubble has Reply (address that character) and dismiss.
 */
export function SpeechBubbles({ lines, slotOf, insets, onReply, onDismiss, headLift = 0, voice }: Props) {
  const geometry = useSceneGeometry()
  const { heights, ref } = useMeasuredHeights()
  const [pinned, setPinned] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  if (!geometry) return null
  const { width: W, height: H } = geometry.layout.container
  const shown = lines.filter((l) => slotOf[l.characterId] && geometry.slotBox(slotOf[l.characterId]!))
  if (!shown.length) return null

  const open = openLines(shown, maxOpenBubbles(W), pinned, expanded)
  const width = expanded && open.has(expanded) ? Math.min(W - 2 * BUBBLE_MARGIN, 380) : bubbleWidth(open.size, W)
  const visibleHeight = Math.max(120, H - insets.top - insets.bottom - 2 * BUBBLE_MARGIN)
  // Open bubbles first (they win space), then chips.
  const ordered = [...shown.filter((l) => open.has(l.key)), ...shown.filter((l) => !open.has(l.key))]
  const head = (l: SpeechLine) => {
    const h = geometry.slotBox(slotOf[l.characterId]!)!.head
    return { x: h.x, y: h.y - headLift }
  }
  // Below the face: where a bubble hangs when the head is too close to the top (M10, tall sprites).
  const chin = (l: SpeechLine) => {
    const box = geometry.slotBox(slotOf[l.characterId]!)!
    return { x: box.head.x, y: box.head.y + SPRITE_FACE_DEPTH * box.height }
  }
  const requests: BubbleRequest[] = ordered.map((l) => ({
    id: l.key,
    anchor: head(l),
    below: chin(l),
    width: open.has(l.key) ? width : Math.min(160, W - 2 * BUBBLE_MARGIN),
    height: heights[l.key] ?? 0,
  }))
  // Lines shown before "More": three, or two when that keeps the bubble above the head (phones);
  // three again when not even two fit above (the bubble then hangs below the face).
  const lineHeight = W >= 640 ? 24 : 20
  const clampFor = (l: SpeechLine) => {
    const room = head(l).y - BUBBLE_GAP - insets.top - BUBBLE_MARGIN
    return room >= BUBBLE_CHROME + 3 * lineHeight || room < BUBBLE_CHROME + 2 * lineHeight ? 3 : 2
  }
  const placed = new Map(placeBubbles(requests, { width: W, height: H, top: insets.top, bottom: insets.bottom }).map((p) => [p.id, p]))
  const measured = (key: string) => heights[key] !== undefined

  return (
    <>
      {ordered.map((l) => {
        const p = placed.get(l.key)!
        const style = { left: p.left, top: p.top, width: p.width, visibility: measured(l.key) ? ('visible' as const) : ('hidden' as const) }
        if (!open.has(l.key)) {
          return (
            <button
              key={l.key}
              ref={ref(l.key)}
              type="button"
              data-testid="speech-chip"
              className="absolute z-20 inline-flex h-10 max-w-40 items-center gap-1 justify-self-start rounded-full bg-amber-50 px-3 text-sm font-semibold text-slate-900 shadow-lg ring-1 ring-black/10"
              style={{ ...style, width: 'auto' }}
              aria-label={`Show what ${l.name} said`}
              onClick={() => {
                setPinned(l.key)
                setExpanded(null)
              }}
            >
              <span className="truncate">{l.name}</span>
              <span aria-hidden="true">…</span>
            </button>
          )
        }
        return (
          <Bubble
            key={l.key}
            boxRef={ref(l.key)}
            line={l}
            style={style}
            tailX={p.tailX}
            tailEdge={p.tailEdge}
            lines={clampFor(l)}
            expanded={expanded === l.key}
            maxTextHeight={visibleHeight - 64}
            onToggle={() => setExpanded((e) => (e === l.key ? null : l.key))}
            onReply={() => onReply(l.characterId)}
            voice={voice ? { playing: voice.playingKey === l.key, toggle: () => (voice.playingKey === l.key ? voice.onStop() : voice.onPlay(l)) } : undefined}
            onDismiss={() => {
              if (expanded === l.key) setExpanded(null)
              onDismiss(l.key)
            }}
          />
        )
      })}
    </>
  )
}

interface BubbleProps {
  boxRef: (el: HTMLElement | null) => void
  line: SpeechLine
  style: { left: number; top: number; width: number; visibility: 'visible' | 'hidden' }
  tailX: number | null
  tailEdge: 'bottom' | 'top'
  /** Lines shown while collapsed (2 or 3). */
  lines: number
  expanded: boolean
  maxTextHeight: number
  onToggle: () => void
  onReply: () => void
  onDismiss: () => void
  voice?: { playing: boolean; toggle: () => void }
}

function Bubble({ boxRef, line, style, tailX, tailEdge, lines, expanded, maxTextHeight, onToggle, onReply, onDismiss, voice }: BubbleProps) {
  const [overflowing, setOverflowing] = useState(false)
  const canToggle = overflowing || expanded
  const text = (
    <p
      // Clamped text taller than its three lines gets "More" (checked after every layout).
      ref={(el) => {
        if (!el || expanded) return
        const over = el.scrollHeight > el.clientHeight + 1
        if (over !== overflowing) setOverflowing(over)
      }}
      className={`text-[15px] leading-5 text-slate-900 sm:text-base sm:leading-6 ${expanded ? 'overflow-y-auto overscroll-contain pr-1' : lines === 2 ? 'line-clamp-2' : 'line-clamp-3'}`}
      style={expanded ? { maxHeight: Math.max(80, maxTextHeight) } : undefined}
    >
      {line.text}
    </p>
  )
  return (
    <section
      ref={boxRef}
      data-testid="speech-bubble"
      data-speaker-id={line.characterId}
      aria-label={`${line.name} says`}
      className="@container absolute z-20 rounded-2xl bg-amber-50 px-3 pb-2.5 pt-1 shadow-[0_6px_20px_rgba(0,0,0,0.45)] ring-1 ring-black/10"
      style={style}
    >
      <header className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold text-amber-900" title={line.name}>
          {line.name}
          {line.toName && <span className="font-normal text-slate-600"> → {line.toName}</span>}
        </h3>
        {voice && (
          <button
            type="button"
            onClick={voice.toggle}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 ${voice.playing ? 'bg-amber-900 text-amber-50' : 'text-amber-900 hover:bg-black/5'}`}
            aria-label={voice.playing ? `Stop ${line.name}'s voice` : `Play ${line.name}'s voice`}
            aria-pressed={voice.playing}
            data-testid="bubble-voice"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
              {voice.playing ? <rect x="6" y="6" width="12" height="12" rx="1.5" /> : <path d="M8 5.5v13l11-6.5z" />}
            </svg>
          </button>
        )}
        <button
          type="button"
          onClick={onReply}
          className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full bg-amber-500 px-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
          aria-label={`Reply to ${line.name}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 6 6v4" />
          </svg>
          <span aria-hidden="true" className="hidden @[13.5rem]:inline">
            Reply
          </span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl leading-none text-slate-600 hover:bg-black/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
          aria-label={`Dismiss ${line.name}'s words`}
        >
          ×
        </button>
      </header>
      {canToggle ? (
        <button type="button" onClick={onToggle} className="relative block w-full text-left focus:outline-none" aria-expanded={expanded} aria-label={expanded ? undefined : `${line.text} (show all)`}>
          {text}
          <span
            className={`text-xs font-semibold text-amber-800 ${expanded ? 'mt-1 block text-right' : 'absolute bottom-0 right-0 bg-gradient-to-l from-amber-50 from-60% to-transparent pl-10'}`}
          >
            {expanded ? 'Less ▴' : 'More ▾'}
          </span>
        </button>
      ) : (
        text
      )}
      {tailX !== null &&
        (tailEdge === 'top' ? (
          <span
            aria-hidden="true"
            data-tail="top"
            className="absolute bottom-full h-0 w-0 border-x-[9px] border-b-[11px] border-x-transparent border-b-amber-50 drop-shadow-[0_-2px_1px_rgba(0,0,0,0.2)]"
            style={{ left: tailX - 9 }}
          />
        ) : (
          <span
            aria-hidden="true"
            data-tail="bottom"
            className="absolute top-full h-0 w-0 border-x-[9px] border-t-[11px] border-x-transparent border-t-amber-50 drop-shadow-[0_2px_1px_rgba(0,0,0,0.25)]"
            style={{ left: tailX - 9 }}
          />
        ))}
    </section>
  )
}
