import { WORN_MAX } from './balance'
import {
  WEAR_SLOTS,
  WEARABLE_CLASSES,
  type Equipment,
  type Item,
  type ItemClass,
  type Player,
  type StatBlock,
  type Wear,
  type WearSlot,
} from './state'

/**
 * Wearable equipment (M22), the pure part: which items are worn and where, and what the player's
 * numbers are with them on. The player wears at most one item per body slot (head, chest, hands,
 * fingers, legs, feet); worn items leave the hotbar and add their bonuses to the player's own
 * stats. `effectiveStats` is the ONE place those are added up: combat, skill checks, defence,
 * healing caps, the health bar and the You page all read it. Putting on and taking off happen in
 * equipment.ts (code only, the playerAction callable; never the storyteller).
 */

export const WEAR_SLOT_LABELS: Record<WearSlot, string> = { head: 'Head', chest: 'Chest', hands: 'Hands', fingers: 'Fingers', legs: 'Legs', feet: 'Feet' }

/** The bonuses a wearable (or everything worn) adds. */
export type WearBonus = Omit<Wear, 'slot'>
export const WEAR_BONUS_STATS = ['armor', 'might', 'agility', 'wits', 'maxHp'] as const satisfies readonly (keyof WearBonus)[]

const NO_BONUS: WearBonus = { armor: 0, might: 0, agility: 0, wits: 0, maxHp: 0 }

export function isWearableClass(cls: ItemClass): boolean {
  return (WEARABLE_CLASSES as readonly ItemClass[]).includes(cls)
}

/** An item the player can put on (it has a body slot). */
export function isWearable(item: Pick<Item, 'wear'> | null | undefined): item is Item & { wear: Wear } {
  return !!item?.wear
}

export function emptyEquipment(): Equipment {
  return { head: null, chest: null, hands: null, fingers: null, legs: null, feet: null }
}

/** What the player wears, every slot present (saves from before M22 have no equipment: nothing worn). */
export function equipmentOf(p: Pick<Player, 'equipment'>): Equipment {
  return { ...emptyEquipment(), ...(p.equipment ?? {}) }
}

/** Worn items in slot order. */
export function wornItems(p: Pick<Player, 'equipment'>): { slot: WearSlot; item: Item }[] {
  const eq = equipmentOf(p)
  return WEAR_SLOTS.flatMap((slot) => (eq[slot] ? [{ slot, item: eq[slot] }] : []))
}

/** The slot an item is worn in right now, or null. */
export function wornSlotOf(p: Pick<Player, 'equipment'>, itemId: string): WearSlot | null {
  return wornItems(p).find((w) => w.item.id === itemId)?.slot ?? null
}

/** Every item the player has: the hotbar's, then what they wear. */
export function carriedItems(p: Pick<Player, 'hotbar' | 'equipment'>): Item[] {
  return [...p.hotbar.filter((it): it is Item => it !== null), ...wornItems(p).map((w) => w.item)]
}

export function wearPoints(b: WearBonus): number {
  return b.armor + b.might + b.agility + b.wits + Math.ceil(b.maxHp / 2)
}

/** One item's bonuses (zero for anything not wearable). */
export function itemBonus(item: Pick<Item, 'wear'>): WearBonus {
  const w = item.wear
  return w ? { armor: w.armor, might: w.might, agility: w.agility, wits: w.wits, maxHp: w.maxHp } : { ...NO_BONUS }
}

/** What everything worn adds together, each stat capped at WORN_MAX (balance.ts). */
export function wornBonus(p: Pick<Player, 'equipment'>): WearBonus {
  const sum = { ...NO_BONUS }
  for (const { item } of wornItems(p)) {
    const b = itemBonus(item)
    for (const k of WEAR_BONUS_STATS) sum[k] += b[k]
  }
  for (const k of WEAR_BONUS_STATS) sum[k] = Math.max(0, Math.min(WORN_MAX[k], sum[k]))
  return sum
}

/**
 * The player's numbers with what they wear: their own stats plus the worn bonuses (capped, see
 * wornBonus). Health is the stored health (the engine keeps it at or below the effective max).
 */
export function effectiveStats(p: Pick<Player, 'stats' | 'equipment'>): StatBlock {
  const s = p.stats
  const b = wornBonus(p)
  return {
    ...s,
    maxHp: s.maxHp + b.maxHp,
    might: s.might + b.might,
    agility: s.agility + b.agility,
    wits: s.wits + b.wits,
    armor: s.armor + b.armor,
    damage: { ...s.damage },
  }
}

/** Short bonus phrases ("Armour +1", "Max health +2"), for the item panel, the You page and the storyteller. */
export function bonusPhrases(b: WearBonus): string[] {
  const out: string[] = []
  if (b.armor) out.push(`Armour +${b.armor}`)
  if (b.might) out.push(`Might +${b.might}`)
  if (b.agility) out.push(`Agility +${b.agility}`)
  if (b.wits) out.push(`Wits +${b.wits}`)
  if (b.maxHp) out.push(`Max health +${b.maxHp}`)
  return out
}

// ---------------------------------------------------------------- slot assignment

/**
 * Words that place a wearable on the body. The head noun of an English item name comes last
 * before any "of …" ("Ring Mail" is mail, "Boots of the Ranger" are boots), so the name is read
 * up to " of " and the last matching word wins; the description is a fallback (first match).
 */
const SLOT_WORDS: Record<WearSlot, readonly string[]> = {
  head: ['helm', 'helmet', 'hat', 'hood', 'cap', 'crown', 'circlet', 'mask', 'cowl', 'visor', 'goggles', 'headband', 'tiara', 'diadem', 'coif', 'bonnet', 'earring', 'veil', 'turban', 'headdress', 'spectacles', 'monocle'],
  chest: ['armour', 'armor', 'mail', 'cuirass', 'breastplate', 'vest', 'jerkin', 'tunic', 'coat', 'cloak', 'robe', 'robes', 'shirt', 'jacket', 'doublet', 'cape', 'mantle', 'tabard', 'gambeson', 'brigandine', 'plate', 'dress', 'gown', 'amulet', 'necklace', 'pendant', 'talisman', 'locket', 'medallion', 'scarf', 'shawl', 'poncho', 'harness', 'corset', 'chainmail', 'hauberk', 'overcoat', 'duster', 'suit', 'apron'],
  hands: ['glove', 'gloves', 'gauntlet', 'gauntlets', 'mitt', 'mitts', 'mittens', 'bracer', 'bracers', 'vambrace', 'vambraces', 'bracelet', 'bangle', 'wristband', 'shield', 'buckler', 'handwraps', 'wraps'],
  fingers: ['ring', 'rings', 'signet', 'band'],
  legs: ['greaves', 'greave', 'leggings', 'legging', 'trousers', 'pants', 'breeches', 'skirt', 'kilt', 'cuisses', 'tassets', 'chausses', 'belt', 'girdle', 'sash', 'kneepads', 'chaps', 'jeans', 'slacks'],
  feet: ['boot', 'boots', 'shoe', 'shoes', 'sandal', 'sandals', 'slipper', 'slippers', 'sabatons', 'clogs', 'sneakers', 'socks', 'footwraps', 'spurs'],
}

const WORD_SLOT: ReadonlyMap<string, WearSlot> = new Map(WEAR_SLOTS.flatMap((slot) => SLOT_WORDS[slot].map((w) => [w, slot] as const)))

/** Where a wearable class sits when nothing in its name or description says. */
export const DEFAULT_SLOT: Record<(typeof WEARABLE_CLASSES)[number], WearSlot> = { armor: 'chest', clothing: 'chest', accessory: 'fingers' }

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z]+/).filter(Boolean)

/**
 * The body slot for a wearable that came without one (deterministic: same words, same slot).
 * From its name (the last slot word before any " of "), else its description (the first slot word),
 * else the class's default (armour and clothing: chest; accessories: fingers).
 */
export function slotFor(item: { name: string; description?: string; class: ItemClass }): WearSlot {
  const head = item.name.toLowerCase().split(/\s+of\s+/)[0] ?? ''
  const fromName = wordsOf(head)
    .map((w) => WORD_SLOT.get(w))
    .filter((s): s is WearSlot => !!s)
    .at(-1)
  if (fromName) return fromName
  const fromDescription = wordsOf(item.description ?? '')
    .map((w) => WORD_SLOT.get(w))
    .find((s): s is WearSlot => !!s)
  if (fromDescription) return fromDescription
  return isWearableClass(item.class) ? DEFAULT_SLOT[item.class as (typeof WEARABLE_CLASSES)[number]] : 'chest'
}
