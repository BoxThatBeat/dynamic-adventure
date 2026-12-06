import type { ClientPlayerAction, Item } from '@adventure/shared'
import { ItemIcon } from './ItemIcon'

interface Props {
  items: Item[]
  hotbarFull: boolean
  disabled: boolean
  onAction: (action: ClientPlayerAction) => void
}

/** Things lying in the room (M5): a small tray of icon chips; tap one to pick it up. */
export function GroundItems({ items, hotbarFull, disabled, onAction }: Props) {
  if (!items.length) return null
  return (
    <div className="flex items-center gap-2 text-sm" data-testid="ground-items">
      <span className="shrink-0 text-xs text-slate-400">On the ground</span>
      <ul className="-my-0.5 flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
        {items.map((it) => (
          <li key={it.id} className="shrink-0">
            <button
              type="button"
              disabled={disabled || hotbarFull}
              onClick={() => onAction({ kind: 'pick_up', itemId: it.id })}
              aria-label={`Pick up ${it.name}`}
              title={hotbarFull ? 'Your hotbar is full' : `Pick up ${it.name}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-600 bg-slate-800/70 py-1 pl-1 pr-3 text-slate-100 hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50"
            >
              <span className="h-8 w-8 shrink-0">
                <ItemIcon item={it} />
              </span>
              <span className="max-w-32 truncate">{it.name}</span>
              <span aria-hidden="true" className="text-amber-300">
                +
              </span>
            </button>
          </li>
        ))}
      </ul>
      {hotbarFull && <span className="shrink-0 text-xs text-amber-200">Hotbar full</span>}
    </div>
  )
}
