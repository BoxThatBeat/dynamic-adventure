import type { AdventureDoc, Room } from '@adventure/shared'
import type { ReactNode } from 'react'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  room: Room | null
  disabled: boolean
  /** Put a suggested text action into the input (exits). */
  onSuggest: (text: string) => void
  /** Look, Journal and You (the player view) buttons (M12: gold and lives moved to the header). */
  tools?: ReactNode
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
 * The tools row (Look, Journal, the player view: M12) and the room's ways out as input suggestions.
 * Health, gold and lives are shown once, in the header (M11/M12). Items live in the hotbar and the
 * ground tray (M5: components/items).
 */
export function PlayerPanel({ adventure, room, disabled, onSuggest, tools }: Props) {
  const inCombat = !!adventure.combat
  return (
    <div className="flex flex-col gap-2 text-sm">
      {tools && (
        <div className="flex flex-wrap items-center justify-end gap-2" data-testid="sheet-tools">
          {tools}
        </div>
      )}

      {room && room.exits.length > 0 && !inCombat && (
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-slate-400">Ways out</span>
          <div className="-my-0.5 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
            {room.exits.map((e) => (
              <button key={e.id} type="button" data-testid="exit-chip" className={`${btn.chip} shrink-0`} disabled={disabled} onClick={() => onSuggest(`go ${e.id}`)} title={e.label}>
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
