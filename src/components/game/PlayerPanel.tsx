import { MAX_DEATHS, type AdventureDoc, type Room } from '@adventure/shared'
import type { ReactNode } from 'react'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  room: Room | null
  disabled: boolean
  /** Put a suggested text action into the input (exits). */
  onSuggest: (text: string) => void
  /** The journal button (M11), at the end of the status row. */
  journal?: ReactNode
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
 * The player's status (gold, lives) and the room's ways out as input suggestions. Health is shown
 * once, in the header (M11: the second bar here was a duplicate). Items live in the hotbar and the
 * ground tray (M5: components/items).
 */
export function PlayerPanel({ adventure, room, disabled, onSuggest, journal }: Props) {
  const p = adventure.player
  const inCombat = !!adventure.combat
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-amber-200">{p.gold} gold</span>
        <span className="text-slate-400">
          Lives {Math.max(0, MAX_DEATHS - p.deaths)}/{MAX_DEATHS}
        </span>
        {journal && <span className="ml-auto">{journal}</span>}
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
