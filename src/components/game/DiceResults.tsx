import type { EventOf, ResolvedEvent } from '@adventure/shared'

type Check = EventOf<'skill_check'>

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`
}

/** A d20 outline. */
function D20({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <path d="M12 2.5 20.5 7.3v9.4L12 21.5l-8.5-4.8V7.3z" />
      <path d="M12 2.5 7.5 15h9z M3.5 7.3 7.5 15 3.5 16.7 M20.5 7.3 16.5 15l4 1.7 M7.5 15 12 21.5 16.5 15" />
    </svg>
  )
}

function CheckResult({ e }: { e: Check }) {
  const face = e.roll.dice[0] ?? 0
  const ok = e.success
  const crit = e.roll.critical
  const mods = e.modifiers.filter((m) => m.value !== 0)
  return (
    <li
      className={`flex flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-xs ${ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10'}`}
      data-testid="dice-result"
      aria-label={`${e.intent}: rolled ${face}, total ${e.roll.total} against ${e.dc}, ${ok ? 'success' : 'failure'}`}
    >
      <span className="flex items-center gap-1.5">
        <D20 className={`h-4 w-4 shrink-0 ${ok ? 'text-emerald-300' : 'text-red-300'}`} />
        <span className="min-w-0 flex-1 truncate text-slate-200 first-letter:uppercase">{e.intent}</span>
        <span className="shrink-0 tabular-nums text-slate-100">
          <strong className={crit ? 'text-amber-300' : ''}>{face}</strong>
          {e.roll.modifier !== 0 && ` ${signed(e.roll.modifier)}`} = <strong>{e.roll.total}</strong>
          <span className="text-slate-400"> vs {e.dc}</span>
        </span>
        <strong className={`shrink-0 ${ok ? 'text-emerald-300' : 'text-red-300'}`}>{crit ? (ok ? 'Natural 20!' : 'Natural 1') : ok ? 'Success' : 'Failure'}</strong>
      </span>
      {mods.length > 0 && (
        <span className="pl-5 text-slate-400">
          {mods.map((m) => `${m.source} ${signed(m.value)}`).join(' · ')}
          {` · ${e.difficulty.replace(/_/g, ' ')}`}
        </span>
      )}
    </li>
  )
}

/**
 * Visible dice results for a log entry (M5): every skill check (item uses roll against the
 * item's tags) with the die face, modifiers, total vs DC and the outcome, plus items that broke
 * or were used up. M6 can add combat rolls (attack/damage events carry DiceRolls too).
 */
export function DiceResults({ events }: { events: readonly ResolvedEvent[] }) {
  const checks = events.filter((e): e is Check => e.type === 'skill_check')
  const lost = events.filter((e): e is EventOf<'item_removed'> => e.type === 'item_removed' && (e.cause === 'broken' || e.cause === 'consumed'))
  if (!checks.length && !lost.length) return null
  return (
    <ul className="flex flex-col gap-1" aria-label="Dice and item results">
      {checks.map((e, i) => (
        <CheckResult key={i} e={e} />
      ))}
      {lost.map((e, i) => (
        <li key={`lost-${i}`} className="text-xs text-amber-200" data-testid="item-lost">
          {e.cause === 'broken' ? `${e.itemName} broke.` : `${e.itemName} is used up.`}
        </li>
      ))}
    </ul>
  )
}
