import { reject, type Ctx } from './context'
import { readPlayerStat, requireHotbarItem, setPlayerStat } from './effects'
import { PLAYER_STATS, type PlayerStat } from './events'
import type { Item, Player, WearSlot } from './state'
import { WEAR_SLOT_LABELS, effectiveStats, emptyEquipment, equipmentOf, isWearable } from './wear'
import { HANDS_FULL, firstFreeSlot } from './world'

/**
 * Putting on and taking off (M22): code only, never the storyteller. The playerAction callable
 * runs `equip` / `unequip` through the engine (engine.ts applyPlayerAction) in one transaction: no
 * model call, no daily turn, no story turn. One item per body slot; putting something on where
 * something is already worn swaps them (the old one goes back to the hotbar in the same step: it
 * always fits, since the new one just left it). Taking off with a full hotbar is refused
 * (HANDS_FULL). Allowed in a fight, where it costs nothing (the player's combat turn is not used):
 * between engine calls it is always the player's turn, so no enemy acts in the middle of it.
 * Every change to the player's numbers is announced (player_changed, kind 'equipment'); taking off
 * something that raised max health brings health down to the new maximum if it was above it.
 */

/** Why this hotbar item cannot be put on now, or null when it can. */
export function equipRefusal(item: Pick<Item, 'name' | 'wear'>): string | null {
  if (!isWearable(item)) return `${item.name} is not something you can wear`
  return null
}

/** Why the item in this slot cannot be taken off now, or null when it can. */
export function unequipRefusal(player: Pick<Player, 'hotbar' | 'equipment'>, slot: WearSlot): string | null {
  const item = equipmentOf(player)[slot]
  if (!item) return `nothing is worn on your ${WEAR_SLOT_LABELS[slot].toLowerCase()}`
  if (!player.hotbar.some((it) => it === null)) return HANDS_FULL
  return null
}

type Numbers = Record<PlayerStat, number>

const WORDS: Partial<Record<PlayerStat, string>> = { maxHp: 'max health', might: 'might', agility: 'agility', wits: 'wits', armor: 'armour' }

function numbers(ctx: Ctx): Numbers {
  return Object.fromEntries(PLAYER_STATS.map((s) => [s, readPlayerStat(ctx, s)])) as Numbers
}

/**
 * Announce what wearing changed (max health and stats; the player's own numbers did not move), and
 * bring health down to a lowered maximum. Uses the same notice as every other change (M12).
 */
function announce(ctx: Ctx, before: Numbers, cause: string): void {
  const after = numbers(ctx)
  for (const stat of PLAYER_STATS) {
    if (stat === 'hp' || stat === 'gold') continue
    const delta = after[stat] - before[stat]
    if (!delta) continue
    ctx.emit({
      type: 'player_changed',
      summary: `${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${WORDS[stat] ?? stat}: ${cause}.`,
      stat,
      before: before[stat],
      after: after[stat],
      delta,
      cause,
      kind: 'equipment',
    })
  }
  const max = effectiveStats(ctx.adv.player).maxHp
  if (ctx.adv.player.stats.hp > max) setPlayerStat(ctx, 'hp', max, cause, 'equipment')
}

/** Put a hotbar wearable on its slot (swapping out whatever is worn there). */
export function equipItem(ctx: Ctx, itemId: string): void {
  const { item, slot } = requireHotbarItem(ctx, itemId)
  const why = equipRefusal(item)
  if (why || !isWearable(item)) reject('not_allowed', why ?? `${item.name} is not something you can wear`)
  const p = ctx.adv.player
  const before = numbers(ctx)
  const equipment = { ...emptyEquipment(), ...(p.equipment ?? {}) }
  const where = item.wear.slot
  const old = equipment[where]
  // The new item leaves the hotbar; the old one (if any) takes its place there.
  p.hotbar[slot] = old
  equipment[where] = item
  p.equipment = equipment
  ctx.emit({
    type: 'item_worn',
    summary: old ? `${p.name} takes off ${old.name} and puts on ${item.name}.` : `${p.name} puts on ${item.name}.`,
    itemId: item.id,
    itemName: item.name,
    slot: where,
    change: 'equipped',
    swappedItemId: old?.id ?? null,
    swappedItemName: old?.name ?? null,
  })
  announce(ctx, before, old ? `put on ${item.name} instead of ${old.name}` : `put on ${item.name}`)
}

/** Take off what is worn on a slot, back into the first free hotbar slot. */
export function unequipSlot(ctx: Ctx, where: WearSlot): void {
  const p = ctx.adv.player
  const why = unequipRefusal(p, where)
  if (why) reject(why === HANDS_FULL ? 'capacity' : 'not_found', why)
  const equipment = equipmentOf(p)
  const item = equipment[where]!
  const before = numbers(ctx)
  const free = firstFreeSlot(ctx.world)
  equipment[where] = null
  p.equipment = equipment
  p.hotbar[free] = item
  ctx.emit({
    type: 'item_worn',
    summary: `${p.name} takes off ${item.name}.`,
    itemId: item.id,
    itemName: item.name,
    slot: where,
    change: 'removed',
    swappedItemId: null,
    swappedItemName: null,
  })
  announce(ctx, before, `took off ${item.name}`)
}

/** The log line of putting on or taking off (code, not the storyteller). */
export function wearLine(action: { kind: 'equip'; itemId: string } | { kind: 'unequip'; slot: WearSlot }, before: { adventure: { player: Player } }): string {
  const p = before.adventure.player
  if (action.kind === 'equip') return `Put on ${p.hotbar.find((it) => it?.id === action.itemId)?.name ?? 'something'}`
  return `Take off ${equipmentOf(p)[action.slot]?.name ?? `what is on your ${WEAR_SLOT_LABELS[action.slot].toLowerCase()}`}`
}
