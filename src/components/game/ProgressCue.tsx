import type { Adventure } from '@adventure/shared'
import { progressLabel } from '../../lib/progress'

/**
 * A light-touch progress cue for the header (M7): three act pips and the current act's number and
 * title (never the later acts: no spoilers). Fits a 390 px phone header next to the title.
 * M11: no tension meter (tension stays inside the engine).
 */

export function ProgressCue({ adventure, className = '' }: { adventure: Adventure; className?: string }) {
  const { act, title, finale } = progressLabel(adventure)
  const ended = adventure.status === 'ended'
  const summary = ended ? 'The story has ended' : `${act} of III${title ? `: ${title}` : ''}${finale ? ', the finale' : ''}.`
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${className}`} data-testid="progress-cue" aria-label={summary} title={summary} role="img">
      <span aria-hidden="true" className="flex shrink-0 items-center gap-0.5">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            data-act-pip={n}
            className={`h-1.5 w-2.5 rounded-full ${ended || n < adventure.act ? 'bg-amber-300/80' : n === adventure.act ? 'bg-amber-300' : 'bg-slate-500/50'} ${!ended && n === adventure.act ? 'ring-1 ring-amber-200/60' : ''}`}
          />
        ))}
      </span>
      <span aria-hidden="true" className="min-w-0 truncate">
        <span className="font-medium text-slate-100">{act}</span>
        {title && <span className="text-slate-300"> · {title}</span>}
        {finale && <span className="text-amber-200"> · Finale</span>}
      </span>
    </span>
  )
}
