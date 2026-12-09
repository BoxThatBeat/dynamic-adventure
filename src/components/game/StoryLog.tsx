import type { TurnRecord } from '@adventure/shared'
import { useEffect, useMemo, useRef } from 'react'
import { characterNames, makeNameOf, speechOf, type NameOf } from '../../lib/dialogue'
import { prefersReducedMotion } from '../../lib/motion'
import { useSettings } from '../../settings/settingsContext'
import { Spinner } from '../Spinner'
import { noticesOf, type NoticeTone } from '../../lib/notices'
import { DiceResults } from './DiceResults'

interface Props {
  turns: TurnRecord[]
  /** Text of the turn/action being processed right now, if any. */
  pending: string | null
  /** false: show only the latest entry (log hidden). */
  expanded: boolean
  /** Names of characters known from live state (present and fallen), for the dice log. */
  names?: Record<string, string>
  /** Older entries can be loaded (M8 log paging). */
  earlier?: { status: 'idle' | 'loading' | 'error'; load: () => void } | null
}

/**
 * Follow the newest entry by scrolling only the log's own scroll box (marked `data-log-scroll`).
 * scrollIntoView would also scroll every ancestor, and with the phone transcript closed (moved
 * below the screen, M16) that would drag the whole game screen up under the player.
 */
function scrollToEnd(end: HTMLElement | null, behavior: ScrollBehavior): void {
  if (!end) return
  const box = end.closest<HTMLElement>('[data-log-scroll]')
  if (!box) {
    end.scrollIntoView?.({ block: 'end', behavior })
    return
  }
  const top = box.scrollHeight - box.clientHeight
  if (typeof box.scrollTo === 'function') box.scrollTo({ top, behavior })
  else box.scrollTop = top
}

/** Engine summaries worth listing under "What happened" (image bookkeeping is not story). */
function details(t: TurnRecord): string[] {
  return t.events
    .filter((e) => e.type !== 'image_requested' && e.type !== 'turn_started' && e.type !== 'tension_changed' && e.type !== 'character_spoke' && e.type !== 'player_changed')
    .map((e) => e.summary)
}

const NOTICE_TONE: Record<NoticeTone, string> = {
  gain: 'text-emerald-300',
  loss: 'text-rose-300',
  growth: 'font-semibold text-violet-200',
  item: 'text-amber-200',
}

/** M12: what changed for the player in this entry and why, always shown (interface, numbers allowed). */
function Notices({ t }: { t: TurnRecord }) {
  const notices = noticesOf(t.events)
  if (!notices.length) return null
  return (
    <ul className="flex flex-col gap-0.5 text-xs wide:text-[13px]" aria-label="What changed for you" data-testid="log-notices">
      {notices.map((n) => (
        <li key={n.key} data-testid="log-notice" data-tone={n.tone} className={NOTICE_TONE[n.tone]}>
          {n.text}
        </li>
      ))}
    </ul>
  )
}

function Entry({ t, names, nameOf, showDice }: { t: TurnRecord; names: Record<string, string>; nameOf: NameOf; showDice: boolean }) {
  const lines = details(t)
  const speech = speechOf(t)
  const to = t.input.to ? (names[t.input.to] ?? 'them') : null
  // Typed with a selected item (M5): name it from the turn's events when it was used.
  const used = t.input.item && t.input.kind === 'text' ? t.events.find((e) => e.type === 'item_used' && e.itemId === t.input.item) : undefined
  const withItem = used?.type === 'item_used' ? used.itemName : null
  return (
    <li className="flex flex-col gap-1.5" data-testid="log-entry" data-n={t.n}>
      {t.input.kind === 'text' && (
        <p className="self-end rounded-2xl rounded-br-sm bg-amber-500/15 px-3 py-1.5 text-amber-100">
          <span className="sr-only">You: </span>
          {to && <span className="mr-1 text-xs font-semibold text-amber-300">To {to}:</span>}
          {withItem && <span className="mr-1 text-xs font-semibold text-amber-300">With {withItem}:</span>}
          {t.input.text}
        </p>
      )}
      {t.input.kind === 'hotspot' && (
        <p className="self-end rounded-2xl rounded-br-sm border border-dashed border-amber-400/40 px-3 py-1.5 text-sm italic text-amber-100/90">
          <span className="sr-only">You tapped: </span>
          {t.input.text}
        </p>
      )}
      {t.input.kind === 'action' && <p className="self-end text-sm italic text-slate-400">{t.input.text}</p>}
      <p className="whitespace-pre-line leading-relaxed text-slate-100" data-testid="log-narration">{t.narration}</p>
      {showDice && <DiceResults events={t.events} nameOf={nameOf} />}
      <Notices t={t} />
      {speech.map((l) => (
        <p key={l.key} className="border-l-2 border-amber-400/60 pl-3 leading-relaxed text-slate-100" data-testid="log-speech">
          <span className="font-semibold text-amber-200">
            {l.name}
            {l.toName ? ` → ${l.toName}` : ''}:
          </span>{' '}
          “{l.text}”
        </p>
      ))}
      {lines.length > 0 && t.input.kind !== 'system' && (
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer select-none py-1">What happened</summary>
          <ul className="list-disc pl-5">
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

export function StoryLog({ turns, pending, expanded, names: liveNames, earlier }: Props) {
  const endRef = useRef<HTMLLIElement>(null)
  const shown = expanded ? turns : turns.slice(-1)
  const last = turns.at(-1)?.n
  const names = useMemo(() => ({ ...characterNames(turns), ...liveNames }), [turns, liveNames])
  const nameOf = useMemo(() => makeNameOf(names), [names])
  // Player settings (M9): dice cards in the log, and following the newest entry.
  const { showDice } = useSettings().settings.display
  const { autoScroll } = useSettings().settings.play
  useEffect(() => {
    if (!autoScroll) return
    scrollToEnd(endRef.current, prefersReducedMotion() ? 'auto' : 'smooth')
  }, [last, pending, expanded, autoScroll])
  return (
    <ol className="flex flex-col gap-4" aria-label="Story log" aria-live="polite">
      {expanded && earlier && (
        <li className="flex justify-center">
          <button type="button" className="min-h-10 rounded-full px-3 text-sm text-amber-300 underline-offset-2 hover:underline disabled:opacity-60" disabled={earlier.status === 'loading'} onClick={earlier.load}>
            {earlier.status === 'loading' ? 'Loading earlier entries…' : earlier.status === 'error' ? 'Could not load earlier entries. Try again' : 'Show earlier entries'}
          </button>
        </li>
      )}
      {shown.map((t) => (
        <Entry key={t.n} t={t} names={names} nameOf={nameOf} showDice={showDice} />
      ))}
      {pending && (
        <li className="flex flex-col gap-1.5" data-testid="log-pending">
          <p className="self-end rounded-2xl rounded-br-sm bg-amber-500/10 px-3 py-1.5 text-amber-100/70">{pending}</p>
          <p className="flex items-center gap-2 text-slate-400">
            <Spinner /> The story unfolds…
          </p>
        </li>
      )}
      <li ref={endRef} aria-hidden="true" />
    </ol>
  )
}
