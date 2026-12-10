import { isTrader, visitedRoomIds, type AdventureDoc, type Character, type Room } from '@adventure/shared'
import { useMemo, type ReactNode } from 'react'
import { CoinIcon } from '../items/TradePanel'
import { btn } from '../ui'

interface Props {
  adventure: AdventureDoc
  room: Room | null
  disabled: boolean
  /** Put a suggested text action into the input (exits). */
  onSuggest: (text: string) => void
  /** Look, Journal and You (the player view) buttons (M12: gold and lives moved to the header). */
  tools?: ReactNode
  /** M21: who is here; a peaceful trader among them gets a Trade chip. */
  characters?: readonly Character[]
  /** M21: open the trade panel with this trader. */
  onTrade?: (characterId: string) => void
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
 * The tools row (Look, Journal, the player view: M12), a Trade chip for each trader here (M21: the
 * trade panel, reachable from the story sheet and the phone's transcript as well as the scene),
 * and the room's ways out as input suggestions. Health, gold and lives are shown once, in the
 * header (M11/M12). Items live in the hotbar and the ground tray (M5: components/items).
 */
export function PlayerPanel({ adventure, room, disabled, onSuggest, tools, characters = [], onTrade }: Props) {
  const inCombat = !!adventure.combat
  // M20: a way out to a place the player has already been gets a small "visited" mark.
  const visited = useMemo(() => visitedRoomIds(adventure), [adventure])
  const traders = onTrade && !inCombat ? characters.filter((c) => isTrader(c) && !c.hostile && c.status === 'active') : []
  return (
    <div className="flex flex-col gap-2 text-sm">
      {tools && (
        <div className="flex flex-wrap items-center justify-end gap-2" data-testid="sheet-tools">
          {tools}
        </div>
      )}

      {traders.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-slate-400">Trade</span>
          <div className="-my-0.5 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
            {traders.map((c) => (
              <button
                key={c.id}
                type="button"
                data-testid="trade-chip"
                className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/10 px-3 py-1.5 text-sm text-amber-100 hover:bg-amber-400/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                onClick={() => onTrade!(c.id)}
                aria-label={`Trade with ${c.name}`}
                aria-haspopup="dialog"
              >
                <CoinIcon className="h-3.5 w-3.5 shrink-0" />
                {c.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {room && room.exits.length > 0 && !inCombat && (
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-slate-400">Ways out</span>
          <div className="-my-0.5 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
            {room.exits.map((e) => (
              <button key={e.id} type="button" data-testid="exit-chip" className={`${btn.chip} shrink-0`} disabled={disabled} onClick={() => onSuggest(`go ${e.id}`)} title={e.label}>
                {exitName(e.id)}
                {e.targetRoomId && visited.has(e.targetRoomId) && (
                  <>
                    {' '}
                    <VisitedMark />
                  </>
                )}
                {e.locked && <span className="text-xs text-slate-400">(locked)</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** M20: "you have been there" beside a way out (footprints; screen readers hear "visited"). */
function VisitedMark() {
  return (
    <svg role="img" aria-label="visited" data-testid="exit-visited" viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-emerald-300" fill="currentColor">
      <title>Visited</title>
      <ellipse cx="8" cy="8.5" rx="2.6" ry="3.6" />
      <ellipse cx="8" cy="15.3" rx="1.7" ry="1.4" />
      <ellipse cx="16" cy="11.5" rx="2.6" ry="3.6" />
      <ellipse cx="16" cy="18.3" rx="1.7" ry="1.4" />
    </svg>
  )
}
