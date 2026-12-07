import { MAX_DEATHS, type AdventureDoc, type Room } from '@adventure/shared'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  room: Room | null
  disabled: boolean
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

/**
 * An exit id as words for its chip: the model writes slugs like 'stairs-down' (seen live), and
 * labels are whole sentences ("Spiral stairs down to the boathouse"), too long for a chip.
 */
function exitName(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * The player's status (health, gold, lives) and the room's ways out as input suggestions.
 * Items live in the hotbar and the ground tray (M5: components/items).
 */
export function PlayerPanel({ adventure, room, disabled, onSuggest }: Props) {
  const p = adventure.player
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

      {room && room.exits.length > 0 && !inCombat && (
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-slate-400">Ways out</span>
          <div className="-my-0.5 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
            {room.exits.map((e) => (
              <button key={e.id} type="button" className={`${btn.chip} shrink-0`} disabled={disabled} onClick={() => onSuggest(`go ${e.id}`)} title={e.label}>
                {exitName(e.id)}
                {e.locked && <span className="text-xs text-slate-400">(locked)</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
