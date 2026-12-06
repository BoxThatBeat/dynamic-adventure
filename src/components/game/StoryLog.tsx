import type { TurnRecord } from '@adventure/shared'
import { useEffect, useRef } from 'react'
import { Spinner } from '../Spinner'

interface Props {
  turns: TurnRecord[]
  /** Text of the turn/action being processed right now, if any. */
  pending: string | null
  /** false: show only the latest entry (log hidden). */
  expanded: boolean
}

/** Engine summaries worth listing under "What happened" (image bookkeeping is not story). */
function details(t: TurnRecord): string[] {
  return t.events.filter((e) => e.type !== 'image_requested' && e.type !== 'turn_started' && e.type !== 'tension_changed').map((e) => e.summary)
}

function Entry({ t }: { t: TurnRecord }) {
  const lines = details(t)
  return (
    <li className="flex flex-col gap-1.5" data-testid="log-entry">
      {t.input.kind === 'text' && (
        <p className="self-end rounded-2xl rounded-br-sm bg-amber-500/15 px-3 py-1.5 text-amber-100">
          <span className="sr-only">You: </span>
          {t.input.text}
        </p>
      )}
      {t.input.kind === 'action' && <p className="self-end text-sm italic text-slate-400">{t.input.text}</p>}
      <p className="whitespace-pre-line leading-relaxed text-slate-100">{t.narration}</p>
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

export function StoryLog({ turns, pending, expanded }: Props) {
  const endRef = useRef<HTMLLIElement>(null)
  const shown = expanded ? turns : turns.slice(-1)
  const last = turns.at(-1)?.n
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' })
  }, [last, pending, expanded])
  return (
    <ol className="flex flex-col gap-4" aria-label="Story log" aria-live="polite">
      {shown.map((t) => (
        <Entry key={t.n} t={t} />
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
