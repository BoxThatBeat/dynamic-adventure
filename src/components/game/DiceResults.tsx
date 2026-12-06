import { PLAYER_ID, type DiceRoll, type EventOf, type ResolvedEvent } from '@adventure/shared'
import type { ReactNode } from 'react'
import { makeNameOf, type NameOf } from '../../lib/dialogue'

type Check = EventOf<'skill_check'>
type Attack = EventOf<'attack'>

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

/** Crossed blades (attacks). */
function Blades({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 4l10 10M14 14l2.5-.5L20 17l-3 3-3.5-3.5L14 14zM20 4L10 14M10 14l-2.5-.5L4 17l3 3 3.5-3.5L10 14z" />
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
      className={`flex flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-xs wide:text-[13px] ${ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/40 bg-red-500/10'}`}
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

/** "4 + 3 + 1" for damage dice and their flat modifier. */
function damageMaths(r: DiceRoll): string {
  return `${r.dice.join(' + ')}${r.modifier ? ` ${r.modifier > 0 ? '+' : '−'} ${Math.abs(r.modifier)}` : ''}`
}

/**
 * One attack (M6): who hit whom with what, the d20 face, its modifiers, the total against the
 * target's defence, the outcome (miss / hit / critical) and, on a hit, the damage dice. The
 * player's attacks are tinted green when they land; hits on the player are red.
 */
function AttackResult({ e, nameOf }: { e: Attack; nameOf: NameOf }) {
  const face = e.roll.dice[0] ?? 0
  const byPlayer = e.attackerId === PLAYER_ID
  const outcome = !e.hit ? 'Miss' : e.critical ? 'Critical hit' : 'Hit'
  const tone = !e.hit ? 'border-slate-600/60 bg-slate-800/50' : byPlayer ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-red-500/50 bg-red-500/15'
  const accent = !e.hit ? 'text-slate-300' : byPlayer ? 'text-emerald-300' : 'text-red-300'
  const mods = e.modifiers.length ? e.modifiers : e.roll.modifier ? [{ source: 'bonus', value: e.roll.modifier }] : []
  const attacker = nameOf(e.attackerId)
  const target = nameOf(e.targetId)
  return (
    <li
      className={`flex flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-xs wide:text-[13px] ${tone}`}
      data-testid="attack-result"
      data-outcome={!e.hit ? 'miss' : e.critical ? 'crit' : 'hit'}
      aria-label={`${attacker} attacks ${target} with ${e.weapon}: rolled ${face}, total ${e.roll.total} against defence ${e.defense}, ${outcome.toLowerCase()}${e.hit ? ` for ${e.damage} damage` : ''}`}
    >
      <span className="flex items-center gap-1.5">
        <Blades className={`h-4 w-4 shrink-0 ${accent}`} />
        <span className="min-w-0 flex-1 truncate text-slate-200">
          <strong className="font-semibold">{attacker}</strong> → {target}
          <span className="text-slate-400"> · {e.weapon}</span>
        </span>
        <strong className={`shrink-0 ${accent} ${e.critical && e.hit ? 'uppercase tracking-wide text-amber-300' : ''}`}>
          {outcome}
          {e.hit && ` · ${e.damage}`}
        </strong>
      </span>
      <span className="pl-5 tabular-nums text-slate-300">
        <D20 className="mr-0.5 inline h-3.5 w-3.5 align-[-2px] text-slate-400" />
        <strong className={e.roll.critical ? 'text-amber-300' : 'text-slate-100'}>{face}</strong>
        {mods.map((m) => (
          <span key={m.source} className="text-slate-400">
            {' '}
            {signed(m.value)} {m.source}
          </span>
        ))}
        {' = '}
        <strong className="text-slate-100">{e.roll.total}</strong>
        <span className="text-slate-400"> vs defence {e.defense}</span>
        {e.roll.critical === 'success' && <span className="text-amber-300"> · natural 20</span>}
        {e.roll.critical === 'failure' && <span className="text-slate-400"> · natural 1</span>}
      </span>
      {e.damageRoll && (
        <span className="pl-5 tabular-nums text-slate-300">
          Damage {e.damageRoll.notation}
          {e.critical && <span className="text-amber-300"> (dice doubled)</span>}: {damageMaths(e.damageRoll)} = <strong className="text-slate-100">{e.damage}</strong>
          <span className="text-slate-400">
            {' '}
            · {e.targetHpAfter > 0 ? `${e.targetId === PLAYER_ID ? 'you have' : `${target} has`} ${e.targetHpAfter} HP left` : `${target === 'You' ? 'you go' : `${target} goes`} down`}
          </span>
        </span>
      )}
    </li>
  )
}

function FleeResult({ e }: { e: EventOf<'flee_attempt'> }) {
  const face = e.roll.dice[0] ?? 0
  return (
    <li
      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs wide:text-[13px] ${e.success ? 'border-sky-500/40 bg-sky-500/10' : 'border-red-500/40 bg-red-500/10'}`}
      data-testid="flee-result"
      aria-label={`Flee: rolled ${face}, total ${e.roll.total} against ${e.roll.target}, ${e.success ? 'escaped' : 'failed'}`}
    >
      <D20 className={`h-4 w-4 shrink-0 ${e.success ? 'text-sky-300' : 'text-red-300'}`} />
      <span className="flex-1 text-slate-200">Flee</span>
      <span className="tabular-nums text-slate-100">
        <strong>{face}</strong>
        {e.roll.modifier !== 0 && ` ${signed(e.roll.modifier)}`} = <strong>{e.roll.total}</strong>
        <span className="text-slate-400"> vs {e.roll.target}</span>
      </span>
      <strong className={e.success ? 'text-sky-300' : 'text-red-300'}>{e.success ? 'Escaped' : 'Caught'}</strong>
    </li>
  )
}

function Line({ children, tone = 'text-slate-300', testId }: { children: ReactNode; tone?: string; testId?: string }) {
  return (
    <li className={`px-1 text-xs wide:text-[13px] ${tone}`} data-testid={testId}>
      {children}
    </li>
  )
}

/**
 * Visible dice and fight results for a log entry, in the order they happened: skill checks
 * (M5), and for fights (M6) initiative, every attack with its roll, modifiers, defence, outcome
 * and damage, defending, fleeing, defeats and loot, standing down, death and the checkpoint,
 * plus items that broke or were used up.
 */
export function DiceResults({ events, nameOf = makeNameOf({}) }: { events: readonly ResolvedEvent[]; nameOf?: NameOf }) {
  const rows: ReactNode[] = []
  events.forEach((e, i) => {
    switch (e.type) {
      case 'skill_check':
        rows.push(<CheckResult key={i} e={e} />)
        break
      case 'attack':
        rows.push(<AttackResult key={i} e={e} nameOf={nameOf} />)
        break
      case 'flee_attempt':
        rows.push(<FleeResult key={i} e={e} />)
        break
      case 'combat_started':
        rows.push(
          <Line key={i} tone="text-red-200" testId="combat-start">
            <strong>Fight!</strong> Initiative: {e.initiative.map((r) => `${nameOf(r.actorId)} ${r.total}`).join(', ')}
          </Line>,
        )
        break
      case 'defended':
        rows.push(
          <Line key={i} testId="combat-defend">
            You brace yourself: +{e.bonus} defence this round.
          </Line>,
        )
        break
      case 'combat_passed':
        rows.push(
          <Line key={i} tone="text-amber-200" testId="combat-pass">
            No attack this turn: the enemies press on.
          </Line>,
        )
        break
      case 'character_defeated':
        rows.push(
          <Line key={i} tone="font-semibold text-emerald-200" testId="combat-defeated">
            {e.name} is defeated{e.droppedItemIds.length ? ` and drops ${e.droppedItemIds.length === 1 ? 'something' : `${e.droppedItemIds.length} things`}` : ''}.
          </Line>,
        )
        break
      case 'peace_made':
        rows.push(
          <Line key={i} tone="font-semibold text-sky-200" testId="combat-peace">
            {e.name} stands down.
          </Line>,
        )
        break
      case 'combat_ended':
        if (e.outcome !== 'player_defeated') {
          rows.push(
            <Line key={i} tone="font-semibold text-amber-200" testId="combat-end">
              {e.outcome === 'victory' ? 'Victory!' : e.outcome === 'fled' ? 'You got away.' : 'The fight is over.'}
            </Line>,
          )
        }
        break
      case 'player_died':
        rows.push(
          <Line key={i} tone="font-semibold text-red-300" testId="combat-death">
            You fall ({e.cause}). {e.livesLeft ? `${e.livesLeft} ${e.livesLeft === 1 ? 'life' : 'lives'} left.` : 'That was your last life.'}
          </Line>,
        )
        break
      case 'checkpoint_restored':
        rows.push(
          <Line key={i} tone="text-slate-200" testId="combat-restore">
            You wake again with {e.hp} HP.
          </Line>,
        )
        break
      case 'item_removed':
        if (e.cause === 'broken' || e.cause === 'consumed') {
          rows.push(
            <li key={i} className="text-xs text-amber-200 wide:text-[13px]" data-testid="item-lost">
              {e.cause === 'broken' ? `${e.itemName} broke.` : `${e.itemName} is used up.`}
            </li>,
          )
        }
        break
      default:
        break
    }
  })
  if (!rows.length) return null
  return (
    <ul className="flex flex-col gap-1" aria-label="Dice and item results">
      {rows}
    </ul>
  )
}
