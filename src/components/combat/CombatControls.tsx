import type { Character, ClientPlayerAction, CombatState, Item, Player } from '@adventure/shared'
import { useState } from 'react'
import type { AttackWeapon, OrderEntry } from '../../lib/combat'
import { consumeVerb } from '../../lib/hotbarSelection'
import { HpBar } from './HpBar'

interface Props {
  combat: CombatState
  player: Player
  enemies: Character[]
  order: OrderEntry[]
  target: Character | null
  onTarget: (id: string) => void
  weapon: AttackWeapon
  /** Healing items in the hotbar; `selectedHealing` is the selected one, if it heals. */
  healing: Item[]
  selectedHealing: Item | null
  /** An action or turn is being resolved (the enemies are acting). */
  busy: boolean
  onAction: (action: ClientPlayerAction) => void
  /** Drop the hotbar selection (Attack goes back to the best weapon). */
  onClearWeapon?: () => void
}

const big =
  'inline-flex min-h-12 flex-col items-center justify-center rounded-xl px-2 text-sm font-semibold leading-tight shadow focus:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50'

/**
 * Combat controls in the story sheet (M6), mobile first: round and turn order, the player's HP,
 * enemy target cards (tap one, or tap the enemy in the scene), what Attack will swing (the
 * selected hotbar item, else the best weapon) and four big buttons: Attack, Defend, Use item
 * (healing), Flee. Every button is a direct `playerAction` (no storyteller call); typed text
 * still works as a creative combat action.
 */
export function CombatControls({ combat, player, enemies, order, target, onTarget, weapon, healing, selectedHealing, busy, onAction, onClearWeapon }: Props) {
  const [picking, setPicking] = useState(false)
  const useTarget = selectedHealing ?? (healing.length === 1 ? healing[0]! : null)
  const useLabel = useTarget ? `${consumeVerb(useTarget)} ${useTarget.name}` : 'Use item'

  function useItem() {
    if (useTarget) {
      setPicking(false)
      onAction({ kind: 'combat_use_item', itemId: useTarget.id })
    } else setPicking((v) => !v)
  }

  return (
    <section aria-label="Combat" data-testid="combat-controls" className="flex flex-col gap-2 rounded-xl border border-red-500/50 bg-red-950/40 p-2.5">
      <header className="flex items-center gap-2 text-xs wide:text-sm">
        <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 font-bold uppercase tracking-wide text-white">Fight</span>
        <span className="text-red-100">Round {combat.round}</span>
        <span className={`font-semibold ${busy ? 'text-slate-300' : 'text-amber-200'}`} role="status">
          {busy ? 'Enemies act…' : 'Your turn'}
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-1.5" aria-label={`Your health ${player.stats.hp} of ${player.stats.maxHp}`}>
          <span className="text-slate-300">You</span>
          <HpBar hp={player.stats.hp} maxHp={player.stats.maxHp} className="w-16 sm:w-24" />
          <span className="tabular-nums text-slate-100">
            {player.stats.hp}/{player.stats.maxHp}
          </span>
        </span>
      </header>

      <ol className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] text-slate-400" aria-label="Turn order">
        {order.map((o, i) => (
          <li key={o.id} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true">›</span>}
            <span className={`${o.current ? 'rounded bg-amber-400/20 px-1 font-semibold text-amber-200' : ''} ${o.out ? 'line-through opacity-60' : ''}`} aria-current={o.current ? 'step' : undefined}>
              {o.player ? 'You' : o.name}
            </span>
          </li>
        ))}
      </ol>

      <div className="-mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 pb-0.5 [scrollbar-width:none]" role="radiogroup" aria-label="Target">
        {enemies.map((e) => {
          const on = e.id === target?.id
          return (
            <button
              key={e.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid="target-card"
              onClick={() => onTarget(e.id)}
              className={`flex min-h-11 min-w-[8.5rem] shrink-0 flex-col justify-center gap-1 rounded-lg border px-2.5 py-1 text-left text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${on ? 'border-red-400 bg-red-500/20 ring-1 ring-red-400' : 'border-slate-600 bg-slate-900/60 hover:border-slate-400'}`}
            >
              <span className="flex items-center gap-1">
                {on && (
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-red-300" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <circle cx="12" cy="12" r="7" />
                    <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
                  </svg>
                )}
                <span className="truncate font-semibold text-slate-100">{e.name}</span>
                <span className="ml-auto tabular-nums text-slate-300">
                  {e.stats.hp}/{e.stats.maxHp}
                </span>
              </span>
              <HpBar hp={e.stats.hp} maxHp={e.stats.maxHp} enemy />
            </button>
          )
        })}
      </div>

      <p className="text-xs leading-snug text-slate-300 wide:text-sm" data-testid="attack-weapon">
        Attack {target ? <strong className="text-slate-100">{target.name}</strong> : 'nobody'} with <strong className="text-slate-100">{weapon.label}</strong>
        <span className="text-slate-400"> ({weapon.detail})</span>
        {weapon.chosen && onClearWeapon ? (
          <button type="button" className="ml-1.5 inline-flex min-h-10 items-center rounded-full border border-slate-600 px-2 align-middle text-[11px] text-slate-300 hover:bg-slate-800" onClick={onClearWeapon}>
            ✕ best weapon
          </button>
        ) : (
          <span className="text-slate-500"> · tap an item to switch</span>
        )}
      </p>

      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          className={`${big} bg-red-600 text-white hover:bg-red-500 focus-visible:ring-red-200`}
          disabled={busy || !target}
          onClick={() => target && onAction({ kind: 'combat_attack', targetId: target.id, itemId: weapon.item?.id ?? null })}
        >
          Attack
        </button>
        <button type="button" className={`${big} border border-slate-500 bg-slate-800 text-slate-100 hover:bg-slate-700 focus-visible:ring-amber-300`} disabled={busy} onClick={() => onAction({ kind: 'combat_defend' })}>
          Defend
        </button>
        <button
          type="button"
          className={`${big} border border-emerald-500/60 bg-emerald-900/40 text-emerald-100 hover:bg-emerald-800/50 focus-visible:ring-emerald-300`}
          disabled={busy || healing.length === 0}
          aria-expanded={useTarget ? undefined : picking}
          title={healing.length ? undefined : 'Nothing to heal with'}
          onClick={useItem}
        >
          <span aria-hidden="true">{useTarget ? consumeVerb(useTarget) : 'Use item'}</span>
          {useTarget && (
            <span aria-hidden="true" className="max-w-full truncate text-[10px] font-normal text-emerald-200/90">
              {useTarget.name}
            </span>
          )}
          <span className="sr-only">{useLabel}</span>
        </button>
        <button type="button" className={`${big} border border-slate-500 bg-slate-800 text-slate-100 hover:bg-slate-700 focus-visible:ring-amber-300`} disabled={busy} onClick={() => onAction({ kind: 'combat_flee' })}>
          Flee
        </button>
      </div>

      {picking && !useTarget && healing.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Choose a healing item">
          {healing.map((it) => (
            <button
              key={it.id}
              type="button"
              disabled={busy}
              className="inline-flex min-h-11 items-center rounded-lg border border-emerald-500/60 px-3 text-sm text-emerald-100 hover:bg-emerald-900/40 disabled:opacity-50"
              onClick={() => {
                setPicking(false)
                onAction({ kind: 'combat_use_item', itemId: it.id })
              }}
            >
              {consumeVerb(it)} {it.name} (+{it.attributes.heal})
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
