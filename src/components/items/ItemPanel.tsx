import type { ClientPlayerAction, Item } from '@adventure/shared'
import { useState } from 'react'
import { IDLE, consumeVerb, itemStats, slotOf, startCombine, startMove, type HotbarSelection } from '../../lib/hotbarSelection'
import { useSettings } from '../../settings/settingsContext'
import { ItemIcon } from './ItemIcon'

interface Props {
  hotbar: readonly (Item | null)[]
  selection: HotbarSelection
  onSelectionChange: (selection: HotbarSelection) => void
  onAction: (action: ClientPlayerAction) => void
  onCombine: (a: Item, b: Item) => void
  inCombat: boolean
  /** A turn or action is in flight: actions are unavailable (selection still works). */
  disabled: boolean
  /** Items a quest needs (M11): item id → quest title. No Drop, Combine or Drink for them. */
  needed?: ReadonlyMap<string, string>
}

const NONE: ReadonlyMap<string, string> = new Map()

function NeededNote({ name, quest }: { name: string; quest: string }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-100" data-testid="item-needed">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-px h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z" />
      </svg>
      <span>
        Needed for the quest “{quest}”. You keep the {name.toLowerCase()} safe: it cannot be dropped, used up or combined.
      </span>
    </p>
  )
}

const small =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-600 px-3 text-sm text-slate-100 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:cursor-not-allowed disabled:opacity-50'
const primary =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:cursor-not-allowed disabled:opacity-50'

function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="-mr-1 -mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl text-slate-400 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
    >
      ×
    </button>
  )
}

/**
 * Detail sheet for the selected hotbar item (M5), shown in the story sheet right above the
 * hotbar: name, class, numbers, tags and description, with Drink/Eat/Use (healing consumables),
 * Combine, Move and Drop (asks first). In combine and move modes it explains the next tap.
 */
export function ItemPanel({ hotbar, selection, onSelectionChange, onAction, onCombine, inCombat, disabled, needed = NONE }: Props) {
  const [confirmDrop, setConfirmDrop] = useState<string | null>(null)
  // Player setting (M9): ask "Drop it here?" first (default) or drop at once.
  const confirmDrops = useSettings().settings.play.confirmDrop
  if (selection.mode === 'idle') return null
  const item = hotbar[slotOf(hotbar, selection.itemId)]
  if (!item) return null
  const close = () => onSelectionChange(IDLE)
  const shell = 'rounded-xl border border-slate-700 bg-slate-900/95 p-2.5 text-sm text-slate-200 shadow-lg'

  if (selection.mode === 'move') {
    return (
      <section className={`${shell} flex items-center gap-2`} aria-label="Move item" data-testid="item-panel">
        <span className="h-9 w-9 shrink-0">
          <ItemIcon item={item} />
        </span>
        <p className="flex-1">
          Tap a slot to move <strong className="text-slate-50">{item.name}</strong> there.
        </p>
        <button type="button" className={small} onClick={() => onSelectionChange({ mode: 'use', itemId: item.id })}>
          Cancel
        </button>
      </section>
    )
  }

  if (selection.mode === 'combine') {
    const second = selection.secondId ? hotbar[slotOf(hotbar, selection.secondId)] : null
    const neededSecond = second ? needed.get(second.id) : undefined
    return (
      <section className={shell} aria-label="Combine items" data-testid="item-panel">
        <div className="flex items-center gap-2">
          <span className="h-10 w-10 shrink-0">
            <ItemIcon item={item} />
          </span>
          <span aria-hidden="true" className="text-lg text-slate-500">
            +
          </span>
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${second ? '' : 'border border-dashed border-emerald-300/60'}`}>
            {second ? <ItemIcon item={second} /> : <span className="text-lg text-emerald-300/80">?</span>}
          </span>
          <p className="min-w-0 flex-1 leading-snug">
            {second ? (
              <>
                Combine <strong className="text-slate-50">{item.name}</strong> and <strong className="text-slate-50">{second.name}</strong>? Both are used up.
              </>
            ) : (
              <>
                Combine <strong className="text-slate-50">{item.name}</strong> with… tap another item.
              </>
            )}
          </p>
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" className={small} onClick={() => onSelectionChange({ mode: 'use', itemId: item.id })}>
            Cancel
          </button>
          <button type="button" className={primary} disabled={!second || disabled || inCombat || !!neededSecond} onClick={() => second && onCombine(item, second)}>
            Combine
          </button>
        </div>
        {second && neededSecond && <NeededNote name={second.name} quest={neededSecond} />}
        {inCombat && <p className="mt-1 text-xs text-amber-200">No time to tinker in the middle of a fight.</p>}
      </section>
    )
  }

  const stats = itemStats(item)
  const quest = needed.get(item.id)
  const heals = item.attributes.heal > 0 && !quest
  const dropping = confirmDrop === item.id
  return (
    <section className={shell} aria-label={item.name} data-testid="item-panel">
      <header className="flex items-start gap-2.5">
        <span className="h-12 w-12 shrink-0 rounded-lg bg-slate-800/80 p-0.5">
          <ItemIcon item={item} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-bold leading-tight text-amber-200">{item.name}</h3>
          <p className="text-xs text-slate-400">
            <span className="capitalize">{item.class}</span>
            {stats.length > 0 && <span> · {stats.join(' · ')}</span>}
          </p>
        </div>
        <CloseButton onClick={close} label="Deselect item" />
      </header>
      {item.tags.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Tags">
          {item.tags.map((t) => (
            <li key={t} className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              {t.replace(/_/g, ' ')}
            </li>
          ))}
        </ul>
      )}
      {item.description && <p className="mt-1.5 line-clamp-2 text-[13px] wide:line-clamp-3 leading-snug text-slate-300">{item.description}</p>}
      {quest ? <NeededNote name={item.name} quest={quest} /> : null}
      <p className="mt-1.5 text-xs text-amber-100/80">Tap something in the scene, or type what you do with it.</p>
      {dropping ? (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2" role="group" aria-label="Confirm drop">
          <span className="mr-auto text-sm">
            Drop it here?<span className="hidden wide:inline"> It stays on the ground.</span>
          </span>
          <button type="button" className={small} onClick={() => setConfirmDrop(null)}>
            Keep
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            disabled={disabled}
            onClick={() => {
              setConfirmDrop(null)
              onAction({ kind: 'drop', itemId: item.id })
            }}
          >
            Drop
          </button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {heals && (
            <button type="button" className={primary} disabled={disabled} onClick={() => onAction(inCombat ? { kind: 'combat_use_item', itemId: item.id } : { kind: 'consume', itemId: item.id })}>
              {consumeVerb(item)}
            </button>
          )}
          {!quest && (
            <button type="button" className={small} disabled={inCombat} onClick={() => onSelectionChange(startCombine(selection))}>
              Combine…
            </button>
          )}
          <button type="button" className={small} onClick={() => onSelectionChange(startMove(selection))}>
            Move
          </button>
          {!inCombat && !quest && (
            <button
              type="button"
              className={`${small} ml-auto`}
              disabled={disabled}
              onClick={() => (confirmDrops ? setConfirmDrop(item.id) : onAction({ kind: 'drop', itemId: item.id }))}
            >
              {confirmDrops ? 'Drop…' : 'Drop'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
