import { WEAR_SLOT_LABELS, equipmentOf, type ClientPlayerAction, type Equipment, type Item } from '@adventure/shared'
import { useState } from 'react'
import { IDLE, consumeVerb, slotOf, startCombine, type HotbarSelection } from '../../lib/hotbarSelection'
import { useSettings } from '../../settings/settingsContext'
import { ItemDetails } from './ItemDetails'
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
  /** M22: what the player wears (an Equip into an occupied slot says what comes off). */
  equipment?: Equipment | undefined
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
 * hotbar: name, class, numbers, tags and description (ItemDetails), with Drink/Eat/Use (healing
 * consumables), Combine and Drop (asks first). In combine mode it explains the next tap. M21: no
 * Move (the hotbar closes its own gaps).
 */
export function ItemPanel({ hotbar, selection, onSelectionChange, onAction, onCombine, inCombat, disabled, needed = NONE, equipment }: Props) {
  const [confirmDrop, setConfirmDrop] = useState<string | null>(null)
  // Player setting (M9): ask "Drop it here?" first (default) or drop at once.
  const confirmDrops = useSettings().settings.play.confirmDrop
  if (selection.mode === 'idle') return null
  const item = hotbar[slotOf(hotbar, selection.itemId)]
  if (!item) return null
  const close = () => onSelectionChange(IDLE)
  const shell = 'rounded-xl border border-slate-700 bg-slate-900/95 p-2.5 text-sm text-slate-200 shadow-lg'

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

  const quest = needed.get(item.id)
  const heals = item.attributes.heal > 0 && !quest
  const dropping = confirmDrop === item.id
  // M22: a wearable goes onto its body slot (code only, no story turn); what is worn there comes back here.
  const wear = item.wear
  const replaces = wear ? equipmentOf({ equipment })[wear.slot] : null
  return (
    <section className={shell} aria-label={item.name} data-testid="item-panel">
      <ItemDetails item={item} aside={<CloseButton onClick={close} label="Deselect item" />} />
      {quest ? <NeededNote name={item.name} quest={quest} /> : null}
      {wear && (
        <p className="mt-1.5 text-xs text-sky-100" data-testid="item-wear-note">
          {replaces
            ? `Equip it to wear it on your ${WEAR_SLOT_LABELS[wear.slot].toLowerCase()} instead of the ${replaces.name}, which goes back to your hotbar.`
            : `Equip it to wear it on your ${WEAR_SLOT_LABELS[wear.slot].toLowerCase()}. Its bonuses count while you wear it.`}
        </p>
      )}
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
          {wear && (
            <button
              type="button"
              className={primary}
              disabled={disabled}
              aria-label={`Equip ${item.name} (${WEAR_SLOT_LABELS[wear.slot].toLowerCase()})`}
              data-testid="equip-button"
              onClick={() => onAction({ kind: 'equip', itemId: item.id })}
            >
              Equip
            </button>
          )}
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
