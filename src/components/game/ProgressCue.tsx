import type { Adventure } from '@adventure/shared'
import { TENSION, progressLabel } from '../../lib/progress'
import { useSettings } from '../../settings/settingsContext'

/**
 * A light-touch progress cue for the header (M7): three act pips, the current act's number and
 * title (never the later acts: no spoilers), and a small "pulse" meter for tension in words.
 * Fits a 390 px phone header next to the title.
 */

export function ProgressCue({ adventure, className = '' }: { adventure: Adventure; className?: string }) {
  const { act, title, tension, finale } = progressLabel(adventure)
  const ended = adventure.status === 'ended'
  const showTension = useSettings().settings.display.showTension
  const t = TENSION[tension]
  const summary = ended ? 'The story has ended' : `${act} of III${title ? `: ${title}` : ''}${finale ? ', the finale' : ''}.${showTension ? ` Tension: ${t.word}.` : ''}`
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
      {!ended && showTension && (
        <span aria-hidden="true" className="flex h-3 shrink-0 items-end gap-px" data-tension={tension}>
          {[1, 2, 3, 4].map((n) => (
            <span key={n} className={`w-[3px] rounded-sm ${n <= t.bars ? t.colour : 'bg-slate-600/60'}`} style={{ height: `${25 * n}%` }} />
          ))}
        </span>
      )}
    </span>
  )
}
