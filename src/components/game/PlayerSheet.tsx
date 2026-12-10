import type { Adventure, ClientPlayerAction } from '@adventure/shared'
import { useEffect, useRef } from 'react'
import { useFocusTrap } from '../../lib/focusTrap'
import { playerView } from '../../lib/playerView'
import { HpBar } from '../combat/HpBar'
import { btn } from '../ui'
import { WornFigure } from './WornFigure'

/**
 * The player view (M12): the character's name, health, might, agility, wits, armour, weapon damage,
 * gold and lives, each with one plain line on what it does, and how they have grown. A modal sheet
 * like the journal (focus trap, Escape, focus back to the button), opened from the story sheet.
 * M22: what the player wears, on a faded figure with the six body slots (WornFigure: select a slot
 * to see the item and Remove it), and every number with what is worn ("Armour 2 (+1)").
 */

function PersonIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="7.5" r="3.5" />
      <path d="M4.5 21c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5" />
    </svg>
  )
}

const toolBtn =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50'

export function PlayerButton({ onOpen, name, compact = false }: { onOpen: () => void; name: string; compact?: boolean }) {
  return (
    <button
      type="button"
      data-testid="player-button"
      aria-haspopup="dialog"
      aria-label={`${name}: your character`}
      title="Your character"
      onClick={onOpen}
      className={`${toolBtn} border-sky-400/40 bg-sky-400/10 text-sky-100 hover:bg-sky-400/20 ${compact ? 'min-h-9 min-w-9 px-2 text-xs' : ''}`}
    >
      <PersonIcon className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
      {!compact && <span>You</span>}
    </button>
  )
}

/** Reveals the room's hidden hotspots (touch screens have no hover). Moved beside the journal in M12. */
export function LookButton({ active, onToggle, compact = false, disabled = false }: { active: boolean; onToggle: () => void; compact?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-testid="look-button"
      aria-pressed={active}
      aria-label={active ? 'Stop looking' : 'Look for things to examine'}
      title={active ? 'Stop looking' : 'Look around'}
      onClick={onToggle}
      disabled={disabled}
      className={`${toolBtn} ${active ? 'border-amber-300 bg-amber-400 text-slate-950 hover:bg-amber-300' : 'border-slate-500/60 bg-slate-800/60 text-slate-100 hover:bg-slate-700'} ${compact ? 'min-h-9 min-w-9 px-2 text-xs' : ''}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className={compact ? 'h-4 w-4' : 'h-5 w-5'} fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      {!compact && <span>Look</span>}
    </button>
  )
}

interface SheetProps {
  adventure: Pick<Adventure, 'player'>
  onClose: () => void
  /** M22: Remove on a worn item (playerAction unequip). Without it the figure is shown read-only (no Remove). */
  onAction?: (action: ClientPlayerAction) => void
  /** A step is in flight. */
  busy?: boolean
  /** Why the last Remove was refused. */
  note?: string | null
}

export function PlayerSheet({ adventure, onClose, onAction, busy = false, note = null }: SheetProps) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const view = playerView(adventure)
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-6" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-sheet-title"
        data-testid="player-sheet"
        className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-700 bg-slate-950 shadow-2xl sm:rounded-2xl"
      >
        <header className="flex items-center gap-2 border-b border-slate-800 px-4 py-2">
          <PersonIcon className="h-5 w-5 text-sky-200" />
          <h2 id="player-sheet-title" className="min-w-0 flex-1 truncate font-semibold text-slate-50">
            {view.name}
          </h2>
          <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close your character" data-autofocus>
            ✕
          </button>
        </header>
        <div className="flex flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <HpBar hp={view.hp} maxHp={view.maxHp} className="w-full shrink-0" />
          <WornFigure player={adventure.player} busy={busy || !onAction} note={note} onAction={(a) => onAction?.(a)} />
          <dl className="flex flex-col divide-y divide-slate-800/80">
            {view.rows.map((r) => (
              <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-0.5 py-2" data-testid={`player-stat-${r.id}`}>
                <dt className="font-medium text-slate-100">{r.label}</dt>
                <dd className="text-right tabular-nums font-semibold text-amber-100">
                  {r.value}
                  {r.worn && (
                    <span className="ml-1 text-sky-200" data-testid="player-stat-worn">
                      ({r.worn})
                    </span>
                  )}
                  {r.detail && <span className="block text-xs font-normal text-slate-400">{r.detail}</span>}
                </dd>
                <dd className="col-span-2 text-sm leading-snug text-slate-400">{r.explain}</dd>
              </div>
            ))}
          </dl>
          {view.growth.length > 0 && (
            <section aria-labelledby="player-growth-h" className="flex flex-col gap-1">
              <h3 id="player-growth-h" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                How you have grown
              </h3>
              <ul className="flex flex-col gap-0.5 text-sm text-violet-200" data-testid="player-growth">
                {view.growth.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
