import type { Item } from '@adventure/shared'

/**
 * Hotbar selection (M5), kept in GameScreen and passed down. Touch first, no drag needed:
 *  - idle:    nothing selected;
 *  - use:     one item selected; the next typed action, hotspot tap or character "Use" uses it;
 *  - combine: the first item is chosen, the next tapped item becomes the second; then Combine;
 *  - move:    the next tapped slot (empty or not) swaps places with the selected item.
 * Tapping the selected item again deselects it; tapping another item selects that one instead.
 */
export type HotbarSelection =
  | { mode: 'idle' }
  | { mode: 'use'; itemId: string }
  | { mode: 'combine'; itemId: string; secondId: string | null }
  | { mode: 'move'; itemId: string }

export const IDLE: HotbarSelection = { mode: 'idle' }

export type Hotbar = readonly (Item | null)[]

export interface TapResult {
  selection: HotbarSelection
  /** Move mode: swap these slots (send `swap_slots`). */
  swap?: { from: number; to: number }
}

export function slotOf(hotbar: Hotbar, itemId: string): number {
  return hotbar.findIndex((it) => it?.id === itemId)
}

/** What a tap on slot `index` does. */
export function tapSlot(sel: HotbarSelection, hotbar: Hotbar, index: number): TapResult {
  const item = hotbar[index] ?? null
  switch (sel.mode) {
    case 'move': {
      const from = slotOf(hotbar, sel.itemId)
      if (from < 0) return { selection: IDLE }
      if (from === index) return { selection: { mode: 'use', itemId: sel.itemId } }
      return { selection: { mode: 'use', itemId: sel.itemId }, swap: { from, to: index } }
    }
    case 'combine':
      if (!item) return { selection: sel }
      if (item.id === sel.itemId) return { selection: { mode: 'use', itemId: sel.itemId } }
      if (item.id === sel.secondId) return { selection: { ...sel, secondId: null } }
      return { selection: { ...sel, secondId: item.id } }
    case 'use':
      if (!item) return { selection: IDLE }
      return { selection: item.id === sel.itemId ? IDLE : { mode: 'use', itemId: item.id } }
    default:
      return { selection: item ? { mode: 'use', itemId: item.id } : IDLE }
  }
}

export function startCombine(sel: HotbarSelection): HotbarSelection {
  return sel.mode === 'idle' ? sel : { mode: 'combine', itemId: sel.itemId, secondId: null }
}

export function startMove(sel: HotbarSelection): HotbarSelection {
  return sel.mode === 'idle' ? sel : { mode: 'move', itemId: sel.itemId }
}

/** Drop references to items that left the hotbar (used, dropped, crafted away). */
export function pruneSelection(sel: HotbarSelection, hotbar: Hotbar): HotbarSelection {
  if (sel.mode === 'idle') return sel
  if (slotOf(hotbar, sel.itemId) < 0) return IDLE
  if (sel.mode === 'combine' && sel.secondId && slotOf(hotbar, sel.secondId) < 0) return { ...sel, secondId: null }
  return sel
}

/** The item a use applies to (only in use mode). */
export function usingItem(sel: HotbarSelection, hotbar: Hotbar): Item | null {
  if (sel.mode !== 'use') return null
  return hotbar.find((it) => it?.id === sel.itemId) ?? null
}

/** "Drink" / "Eat" / "Use" for healing consumables. */
export function consumeVerb(item: Item): string {
  if (item.tags.includes('drinkable') || item.tags.includes('liquid')) return 'Drink'
  if (item.tags.includes('edible')) return 'Eat'
  return 'Use'
}

/** Short stat lines for the detail panel ("Damage 1d6+1", "Heals 5", …). */
export function itemStats(item: Item): string[] {
  const a = item.attributes
  const out: string[] = []
  if (a.damage) out.push(`Damage ${a.damage.count}d${a.damage.sides}${a.damage.bonus ? (a.damage.bonus > 0 ? `+${a.damage.bonus}` : a.damage.bonus) : ''}`)
  if (a.attackBonus) out.push(`Attack +${a.attackBonus}`)
  if (a.armor) out.push(`Armour ${a.armor}`)
  if (a.heal) out.push(`Heals ${a.heal}`)
  if (a.uses !== null) out.push(`${a.uses} ${a.uses === 1 ? 'use' : 'uses'} left`)
  if (a.keyId) out.push('Opens a lock')
  if (a.value) out.push(`Worth ${a.value} gold`)
  return out
}
