import type { AdventureDoc, Character, ClientPlayerAction, Item } from '@adventure/shared'
import { useState } from 'react'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  characters: Character[]
  disabled: boolean
  onAction: (action: ClientPlayerAction) => void
}

/** Minimal combat controls (M6 builds the full combat UI with turn order and dice log). */
export function CombatPanel({ adventure, characters, disabled, onAction }: Props) {
  const combat = adventure.combat
  const weapons = adventure.player.hotbar.filter((it): it is Item => !!it && it.class === 'weapon')
  const [weaponId, setWeaponId] = useState<string>(weapons[0]?.id ?? '')
  if (!combat) return null
  const enemies = combat.enemyIds.map((id) => characters.find((c) => c.id === id)).filter((c): c is Character => !!c && c.status === 'active')
  // '' = bare hands; a weapon that left the hotbar falls back to the first one carried.
  const weapon = weaponId === '' || weapons.some((w) => w.id === weaponId) ? weaponId : (weapons[0]?.id ?? '')
  return (
    <section aria-label="Combat" className="flex flex-col gap-2 rounded-xl border border-red-500/40 bg-red-950/30 p-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-red-200">Combat · round {combat.round}</h3>
        {weapons.length > 0 && (
          <label className="flex items-center gap-1 text-sm text-slate-300">
            With
            <select className="min-h-9 rounded border border-slate-600 bg-slate-900 px-2 text-slate-100" value={weapon} onChange={(e) => setWeaponId(e.target.value)}>
              {weapons.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
              <option value="">bare hands</option>
            </select>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {enemies.map((e) => (
          <button key={e.id} type="button" className={btn.danger} disabled={disabled} onClick={() => onAction({ kind: 'combat_attack', targetId: e.id, itemId: weapon || null })}>
            Attack {e.name} ({e.stats.hp}/{e.stats.maxHp})
          </button>
        ))}
        <button type="button" className={btn.secondary} disabled={disabled} onClick={() => onAction({ kind: 'combat_defend' })}>
          Defend
        </button>
        <button type="button" className={btn.secondary} disabled={disabled} onClick={() => onAction({ kind: 'combat_flee' })}>
          Flee
        </button>
      </div>
    </section>
  )
}
