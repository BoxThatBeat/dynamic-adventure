import { MAX_DEATHS, type AdventureDoc, type ClientPlayerAction, type Item, type Room } from '@adventure/shared'
import { useState } from 'react'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  room: Room | null
  disabled: boolean
  onAction: (action: ClientPlayerAction) => void
  /** Put a suggested text action into the input (exits). */
  onSuggest: (text: string) => void
}

export function HealthBar({ hp, maxHp }: { hp: number; maxHp: number }) {
  const pct = Math.max(0, Math.min(100, Math.round((hp / Math.max(1, maxHp)) * 100)))
  const colour = pct > 50 ? 'bg-emerald-500' : pct > 25 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2" aria-label={`Health ${hp} of ${maxHp}`}>
      <div className="h-2.5 w-24 overflow-hidden rounded-full bg-slate-700 sm:w-32">
        <div className={`h-full ${colour}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-sm tabular-nums text-slate-200">
        {hp}/{maxHp}
      </span>
    </div>
  )
}

function itemHint(it: Item): string {
  const a = it.attributes
  const bits: string[] = [it.class]
  if (a.damage) bits.push(`${a.damage.count}d${a.damage.sides}${a.damage.bonus ? `+${a.damage.bonus}` : ''}`)
  if (a.heal) bits.push(`heals ${a.heal}`)
  if (a.uses !== null) bits.push(`${a.uses} left`)
  if (a.armor) bits.push(`armour ${a.armor}`)
  return bits.join(' · ')
}

/**
 * Minimal text UI for the player's state until the hotbar (M5) and hotspots (M4) exist:
 * health, gold, items with use/drop, things on the ground, and exits as suggestions.
 */
export function PlayerPanel({ adventure, room, disabled, onAction, onSuggest }: Props) {
  const p = adventure.player
  const [open, setOpen] = useState<string | null>(null)
  const items = p.hotbar.filter((it): it is Item => it !== null)
  const inCombat = !!adventure.combat
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <HealthBar hp={p.stats.hp} maxHp={p.stats.maxHp} />
        <span className="text-amber-200">{p.gold} gold</span>
        <span className="text-slate-400">
          Lives {Math.max(0, MAX_DEATHS - p.deaths)}/{MAX_DEATHS}
        </span>
      </div>

      <div>
        <h3 className="sr-only">Items</h3>
        {items.length === 0 ? (
          <p className="text-slate-500">You carry nothing.</p>
        ) : (
          <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Your items">
            {items.map((it) => (
              <li key={it.id} className="shrink-0">
                <button
                  type="button"
                  className={`${btn.chip} ${open === it.id ? 'border-amber-400' : ''}`}
                  aria-expanded={open === it.id}
                  onClick={() => setOpen(open === it.id ? null : it.id)}
                  title={itemHint(it)}
                >
                  {it.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {open &&
          (() => {
            const it = items.find((i) => i.id === open)
            if (!it) return null
            return (
              <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 p-2" data-testid="item-menu">
                <span className="mr-auto text-slate-300">
                  <strong className="text-slate-100">{it.name}</strong> — {itemHint(it)}
                  {it.description && <span className="block text-xs text-slate-500">{it.description}</span>}
                </span>
                {it.attributes.heal > 0 && (
                  <button type="button" className={btn.secondary} disabled={disabled} onClick={() => (setOpen(null), onAction(inCombat ? { kind: 'combat_use_item', itemId: it.id } : { kind: 'consume', itemId: it.id }))}>
                    Use
                  </button>
                )}
                {!inCombat && (
                  <button type="button" className={btn.secondary} disabled={disabled} onClick={() => (setOpen(null), onAction({ kind: 'drop', itemId: it.id }))}>
                    Drop
                  </button>
                )}
                <button type="button" className={btn.ghost} disabled={disabled} onClick={() => (setOpen(null), onSuggest(`use the ${it.name.toLowerCase()} to `))}>
                  Use on…
                </button>
              </div>
            )
          })()}
      </div>

      {room && room.groundItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-400">On the ground:</span>
          {room.groundItems.map((it) => (
            <button key={it.id} type="button" className={btn.chip} disabled={disabled || inCombat} onClick={() => onAction({ kind: 'pick_up', itemId: it.id })} aria-label={`Pick up ${it.name}`}>
              + {it.name}
            </button>
          ))}
        </div>
      )}

      {room && room.exits.length > 0 && !inCombat && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-400">Ways out:</span>
          {room.exits.map((e) => (
            <button key={e.id} type="button" className={btn.chip} disabled={disabled} onClick={() => onSuggest(`go ${e.id}`)} title={e.label}>
              {e.id}
              {e.locked && <span className="text-xs text-slate-400">(locked)</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
