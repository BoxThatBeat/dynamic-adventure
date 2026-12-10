import { WEAR_SLOTS, WEAR_SLOT_LABELS, equipmentOf, unequipRefusal, type ClientPlayerAction, type Player, type WearSlot } from '@adventure/shared'
import { useState } from 'react'
import { ItemDetails } from '../items/ItemDetails'
import { ItemIcon } from '../items/ItemIcon'

/**
 * M22 (owner: "Show each slot on a faded character in the 'You' page"): a faded figure (inline SVG,
 * no generated picture) with the six body slots on it: head, chest, hands, fingers, legs, feet. Each
 * slot shows what is worn there (its icon) or an empty marker; selecting one shows the worn item's
 * stats (ItemDetails, the same description as the hotbar and the trade panel) and Remove, which
 * puts it back into the hotbar (code only, no story turn; refused with the reason when the hotbar
 * is full). Slots are buttons in body order, so they work with the keyboard and a screen reader.
 */

/** Where each slot sits on the figure (centre, % of the box). Hands on one side, the ring hand on the other. */
const PLACES: Record<WearSlot, { left: string; top: string }> = {
  head: { left: '50%', top: '9%' },
  chest: { left: '50%', top: '33%' },
  hands: { left: '15%', top: '51%' },
  fingers: { left: '85%', top: '51%' },
  legs: { left: '50%', top: '66%' },
  feet: { left: '50%', top: '90%' },
}

const HINT: Record<WearSlot, string> = {
  head: 'a hat, hood or helm',
  chest: 'armour, a coat, a cloak or an amulet',
  hands: 'gloves, bracers or a shield',
  fingers: 'a ring',
  legs: 'leggings, greaves or a belt',
  feet: 'boots or shoes',
}

function Silhouette() {
  return (
    <svg aria-hidden="true" viewBox="0 0 120 160" className="absolute inset-0 h-full w-full text-sky-200/15" fill="currentColor">
      <circle cx="60" cy="17" r="11" />
      <path d="M60 31c-12 0-21 4-25 10l-12 30c-1.5 4 3 6.5 5.5 3L38 56v28c0 3 1 5 3 6l1 2-2 52c0 4 6 5 8 1l12-46 12 46c2 4 8 3 8-1l-2-52 1-2c2-1 3-3 3-6V56l9.5 18c2.5 3.5 7 1 5.5-3L85 41c-4-6-13-10-25-10z" />
    </svg>
  )
}

interface Props {
  player: Pick<Player, 'equipment' | 'hotbar'>
  /** A step is in flight: Remove waits. */
  busy: boolean
  /** Why the last Remove was refused (from the server), shown under the slot. */
  note?: string | null
  onAction: (action: ClientPlayerAction) => void
}

export function WornFigure({ player, busy, note = null, onAction }: Props) {
  const equipment = equipmentOf(player)
  const [picked, setPicked] = useState<WearSlot | null>(null)
  // Open on the first worn slot, so the sheet shows what is worn without a tap.
  const selected = picked ?? WEAR_SLOTS.find((s) => equipment[s]) ?? null
  const item = selected ? equipment[selected] : null
  const refusal = selected && item ? unequipRefusal(player, selected) : null
  const label = selected ? WEAR_SLOT_LABELS[selected].toLowerCase() : ''
  return (
    <section aria-labelledby="player-worn-h" className="flex flex-col gap-2" data-testid="player-worn">
      <h3 id="player-worn-h" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        What you wear
      </h3>
      <div className="relative mx-auto aspect-[3/4] w-full max-w-[15rem]" data-testid="worn-figure">
        <Silhouette />
        <ul className="contents" aria-label="Body slots">
          {WEAR_SLOTS.map((slot) => {
            const worn = equipment[slot]
            const on = selected === slot
            return (
              <li key={slot} className="absolute -translate-x-1/2 -translate-y-1/2" style={PLACES[slot]}>
                <button
                  type="button"
                  data-testid={`worn-slot-${slot}`}
                  data-worn={worn ? worn.id : undefined}
                  aria-pressed={on}
                  aria-label={`${WEAR_SLOT_LABELS[slot]}: ${worn ? worn.name : 'nothing worn'}`}
                  onClick={() => setPicked(slot)}
                  className={`flex h-14 w-14 flex-col items-center justify-center rounded-xl border text-[10px] leading-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                    worn ? 'border-sky-300/60 bg-slate-900/90' : 'border-dashed border-slate-500/70 bg-slate-950/60 text-slate-400'
                  } ${on ? 'ring-2 ring-amber-300' : ''}`}
                >
                  {worn ? (
                    <span className="h-9 w-9">
                      <ItemIcon item={worn} />
                    </span>
                  ) : (
                    <span aria-hidden="true" className="text-base leading-none text-slate-500">
                      +
                    </span>
                  )}
                  <span aria-hidden="true" className={`mt-0.5 ${worn ? 'text-sky-100' : ''}`}>
                    {WEAR_SLOT_LABELS[slot]}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      {selected && (
        <div className="rounded-xl border border-slate-700 bg-slate-900/80 p-2.5" data-testid="worn-detail" aria-live="polite">
          {item ? (
            <>
              <ItemDetails item={item} />
              <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                {(refusal || note) && (
                  <p className="mr-auto text-xs text-amber-200" data-testid="worn-refusal">
                    {refusal ?? note}
                  </p>
                )}
                <button
                  type="button"
                  data-testid="remove-button"
                  aria-label={`Remove ${item.name} (back to your hotbar)`}
                  disabled={busy || !!refusal}
                  onClick={() => onAction({ kind: 'unequip', slot: selected })}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-500 px-4 text-sm font-semibold text-slate-100 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Remove
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-300">
              Nothing on your {label}. Select {HINT[selected]} in your hotbar and tap Equip.
            </p>
          )}
        </div>
      )}
      {!selected && <p className="text-sm text-slate-400">You wear nothing yet. Select clothing, armour or an accessory in your hotbar and tap Equip.</p>}
    </section>
  )
}
