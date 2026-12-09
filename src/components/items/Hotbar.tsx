import { HOTBAR_SIZE, type ClientPlayerAction, type Item } from '@adventure/shared'
import { useEffect, useState, type DragEvent } from 'react'
import { slotOf, tapSlot, type HotbarSelection } from '../../lib/hotbarSelection'
import { ItemIcon } from './ItemIcon'

interface Props {
  hotbar: readonly (Item | null)[]
  selection: HotbarSelection
  onSelectionChange: (selection: HotbarSelection) => void
  /** Direct actions (swap from move mode or drag and drop). */
  onAction: (action: ClientPlayerAction) => void
  disabled: boolean
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * The 8-slot hotbar above the text input (M5). Mobile first: one row that fits a 390 px phone
 * (slots are ≥ 44 px squares there) and grows to at most 64 px on wide screens. Tap to select
 * (the detail panel opens above), tap again to deselect. Combine and Move modes come from the
 * panel; in move mode every slot is a target. With a mouse, items can also be dragged onto
 * another slot, and keys 1–8 select a slot when the text box is not focused.
 */
export function Hotbar({ hotbar, selection, onSelectionChange, onAction, disabled }: Props) {
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const slots = Array.from({ length: HOTBAR_SIZE }, (_, i) => hotbar[i] ?? null)
  const selectedSlot = selection.mode === 'idle' ? -1 : slotOf(hotbar, selection.itemId)
  const secondSlot = selection.mode === 'combine' && selection.secondId ? slotOf(hotbar, selection.secondId) : -1
  const moving = selection.mode === 'move'

  function tap(index: number) {
    const r = tapSlot(selection, hotbar, index)
    if (r.swap) {
      if (disabled) return
      onAction({ kind: 'swap_slots', ...r.swap })
    }
    onSelectionChange(r.selection)
  }

  // Desktop: number keys pick a slot (Escape clears) unless the player is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      const n = Number(e.key)
      if (Number.isInteger(n) && n >= 1 && n <= HOTBAR_SIZE) tap(n - 1)
      else if (e.key === 'Escape' && selection.mode !== 'idle') {
        e.preventDefault() // consumed: the phone transcript stays open (M16)
        onSelectionChange({ mode: 'idle' })
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const drop = (to: number) => (e: DragEvent) => {
    e.preventDefault()
    const from = dragFrom
    setDragFrom(null)
    setDragOver(null)
    if (from === null || from === to || disabled) return
    onAction({ kind: 'swap_slots', from, to })
  }

  return (
    <ol className="mx-auto grid w-full max-w-[34rem] grid-cols-8 gap-1 wide:gap-1.5" aria-label="Hotbar" data-testid="hotbar">
      {slots.map((item, i) => {
        const selected = i === selectedSlot
        const second = i === secondSlot
        const ring = selected
          ? 'border-amber-300 bg-amber-400/20 ring-2 ring-amber-300'
          : second
            ? 'border-emerald-300 bg-emerald-400/15 ring-2 ring-emerald-300'
            : moving || dragOver === i
              ? 'border-dashed border-amber-300/70 bg-slate-800/80'
              : 'border-slate-600/80 bg-slate-800/70 hover:border-slate-400'
        const uses = item?.attributes.uses ?? null
        return (
          <li key={i} className="min-w-0">
            <button
              type="button"
              data-testid="hotbar-slot"
              data-slot={i}
              aria-label={item ? `${item.name}${uses !== null ? `, ${uses} left` : ''}` : moving ? `Move to empty slot ${i + 1}` : `Empty slot ${i + 1}`}
              aria-pressed={item ? selected || second : undefined}
              title={item ? `${item.name} (${i + 1})` : undefined}
              disabled={!item && !moving && dragFrom === null}
              draggable={!!item && !disabled}
              onDragStart={(e) => {
                setDragFrom(i)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', String(i))
              }}
              onDragEnd={() => {
                setDragFrom(null)
                setDragOver(null)
              }}
              onDragOver={(e) => {
                if (dragFrom === null) return
                e.preventDefault()
                setDragOver(i)
              }}
              onDragLeave={() => setDragOver((v) => (v === i ? null : v))}
              onDrop={drop(i)}
              onClick={() => tap(i)}
              className={`relative flex aspect-square w-full max-w-16 items-center justify-center justify-self-center rounded-xl border p-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:cursor-default ${ring}`}
            >
              {item ? (
                <ItemIcon item={item} />
              ) : (
                <span aria-hidden="true" className="text-[10px] font-medium text-slate-600">
                  {i + 1}
                </span>
              )}
              {uses !== null && item && (
                <span aria-hidden="true" className="absolute bottom-0.5 right-1 text-[10px] font-bold leading-none text-amber-100 [text-shadow:0_1px_2px_#000]">
                  {uses}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ol>
  )
}
