import { ACT_BUDGETS, BOSS_HP_MULTIPLIER, TEXT_LIMITS, type ActBudget } from './balance'
import { averageDamage, diceNotation, type DiceSpec } from './dice'
import type { Clamp } from './events'
import type { Act, CharacterRole, Item, ItemClass, StatBlock, Wear } from './state'
import type { ItemProposal, StatsProposal } from './tools'
import { clampInt, truncate } from './util'
import { isWearableClass, slotFor, wearPoints, type WearBonus } from './wear'

/**
 * Budget clamps. The LLM proposes numbers; these functions bring them inside the act's
 * budget and report every change as a Clamp (so outcomes can say "clamped" and the
 * narrator/LLM learns the limits).
 */

export type ClampSink = (field: string, requested: Clamp['requested'], applied: Clamp['applied'], reason: string) => void

export function budgetFor(act: Act): ActBudget {
  return ACT_BUDGETS[act]
}

/** Allowed die sizes, ascending. */
export const DIE_SIZES = [2, 3, 4, 6, 8, 10, 12] as const

function snapSides(sides: number): number {
  let best: number = DIE_SIZES[0]
  for (const s of DIE_SIZES) if (Math.abs(s - sides) < Math.abs(best - sides)) best = s
  return best
}

/**
 * Clamp dice to ranges and to a maximum average. Reduction order keeps the weapon's feel:
 * fewer dice first, then a smaller bonus, then smaller dice.
 */
export function clampDice(
  input: { count: number; sides: number; bonus?: number | undefined },
  avgMax: number,
  field: string,
  sink: ClampSink,
): DiceSpec {
  const requested: DiceSpec = {
    count: Math.round(input.count),
    sides: Math.round(input.sides),
    bonus: Math.round(input.bonus ?? 0),
  }
  const spec: DiceSpec = {
    count: clampInt(input.count, 1, 4),
    sides: snapSides(input.sides),
    bonus: clampInt(input.bonus ?? 0, -5, 10),
  }
  let guard = 0
  while (averageDamage(spec) > avgMax && guard++ < 50) {
    if (spec.count > 1) spec.count--
    else if (spec.bonus > 0) spec.bonus--
    else {
      const idx = DIE_SIZES.indexOf(spec.sides as (typeof DIE_SIZES)[number])
      if (idx > 0) spec.sides = DIE_SIZES[idx - 1]!
      else if (spec.bonus > -5) spec.bonus--
      else break
    }
  }
  const before = diceNotation({
    count: Math.max(1, requested.count),
    sides: Math.max(1, requested.sides),
    bonus: requested.bonus,
  })
  const after = diceNotation(spec)
  if (before !== after) sink(field, before, after, `max average damage ${avgMax}`)
  return spec
}

function num(
  requested: number | undefined,
  fallback: number,
  min: number,
  max: number,
  field: string,
  reason: string,
  sink: ClampSink,
): number {
  if (requested === undefined) return clampInt(fallback, min, max)
  const applied = clampInt(requested, min, max)
  if (applied !== requested) sink(field, requested, applied, reason)
  return applied
}

export function clampText(value: string, max: number, field: string, sink: ClampSink): string {
  const out = truncate(value, max)
  if (out !== value.trim()) sink(field, `${value.length} chars`, `${out.length} chars`, `max ${max} characters`)
  return out
}

const DAMAGE_CLASSES: ReadonlySet<ItemClass> = new Set(['weapon', 'tool', 'consumable'])

export interface ItemContext {
  id: string
  act: Act
  turn: number
  origin: Item['origin']
  /** Resolved key id (the engine looks up the exit). */
  keyId: string | null
  /** Prefix for clamp field names, e.g. "newItem." */
  prefix?: string
}

/** Turn a proposal into a stored Item, clamped to the act budget. */
export function clampItem(p: ItemProposal, ctx: ItemContext, sink: ClampSink): Item {
  const b = budgetFor(ctx.act).item
  const pre = ctx.prefix ?? ''
  let changed = false
  const s: ClampSink = (f, r, a, why) => {
    changed = true
    sink(pre + f, r, a, why)
  }
  // M22: what is described as armour is worn (it has a body slot), so an armour-tagged tool or misc
  // item becomes a piece of armour.
  let cls: ItemClass = p.class
  if ((cls === 'misc' || cls === 'tool') && p.tags.includes('armor')) {
    s('class', cls, 'armor', 'armour is worn on a body slot')
    cls = 'armor'
  }
  const wearable = isWearableClass(cls)

  let damage: DiceSpec | null = null
  if (p.damage && DAMAGE_CLASSES.has(cls)) {
    damage = clampDice(p.damage, cls === 'weapon' ? b.weaponDamageAvgMax : b.otherDamageAvgMax, 'damage', s)
  } else if (p.damage) {
    s('damage', diceNotation({ count: Math.max(1, Math.round(p.damage.count)), sides: Math.max(1, Math.round(p.damage.sides)), bonus: Math.round(p.damage.bonus ?? 0) }), null, `${cls} items deal no damage`)
  } else if (cls === 'weapon') {
    damage = { count: 1, sides: 4, bonus: 0 }
  }

  const onlyFor = (allowed: boolean, field: string, requested: number | undefined, fallback: number, max: number, why: string) => {
    if (allowed) return num(requested, fallback, 0, max, field, why, s)
    if (requested !== undefined && Math.round(requested) !== 0) s(field, requested, 0, `${cls} items cannot have ${field}`)
    return 0
  }
  const attackBonus = onlyFor(cls === 'weapon', 'attackBonus', p.attackBonus, 0, b.attackBonusMax, `act ${ctx.act} max ${b.attackBonusMax}`)
  // A wearable's armour counts while worn (wear.armor below), not while carried.
  const armor = wearable ? 0 : onlyFor(cls === 'misc' || cls === 'tool', 'armor', p.armor, 0, b.armorMax, `act ${ctx.act} max ${b.armorMax}`)
  const heal = onlyFor(cls === 'consumable', 'heal', p.heal, 0, b.healMax, `act ${ctx.act} max ${b.healMax}`)

  // Limited uses (M12): consumables, and items the storyteller marks single-use (a key that stays in
  // its lock, a thrown flask, a torch that burns out). A weapon is single-use only when thrown or
  // explosive (a sword is not used up).
  let uses: number | null = null
  const singleUseOk = !wearable && (cls !== 'weapon' || p.tags.includes('throwable') || p.tags.includes('explosive'))
  if (cls === 'consumable') {
    uses = p.singleUse ? 1 : num(p.uses, 1, 1, b.usesMax, 'uses', `max ${b.usesMax} uses`, s)
    if (p.singleUse && p.uses !== undefined && Math.round(p.uses) !== 1) s('uses', p.uses, 1, 'single-use')
  } else if (p.singleUse && singleUseOk) {
    uses = 1
  } else {
    if (p.singleUse) s('singleUse', true, false, wearable ? 'worn things are not used up' : 'only thrown or explosive weapons are used up')
    if (p.uses !== undefined) s('uses', p.uses, null, 'only consumables and single-use items have limited uses')
  }

  const value = num(p.value, 1, 0, b.valueMax, 'value', `act ${ctx.act} max ${b.valueMax}`, s)

  const tags = [...new Set(p.tags)]
  if (tags.length > 8) s('tags', tags.length, 8, 'max 8 tags')

  const wear = clampWear(p, cls, ctx.act, s)

  const name = clampText(p.name || 'Unnamed item', TEXT_LIMITS.name, 'name', s) || 'Unnamed item'
  const item: Item = {
    id: ctx.id,
    name,
    description: clampText(p.description, TEXT_LIMITS.description, 'description', s),
    class: cls,
    tags: tags.slice(0, 8),
    attributes: { damage, attackBonus, armor, heal, uses, value, keyId: ctx.keyId },
    sprite: { prompt: clampText(p.spritePrompt || p.name, TEXT_LIMITS.prompt, 'spritePrompt', s), assetId: null },
    origin: ctx.origin,
    createdTurn: ctx.turn,
    clamped: false,
  }
  if (wear) item.wear = wear
  item.clamped = changed
  return item
}

/** Bonus fields of a proposal, by the stat they add to. */
const BONUS_FIELDS = { armor: 'armor', might: 'mightBonus', agility: 'agilityBonus', wits: 'witsBonus', maxHp: 'maxHpBonus' } as const satisfies Record<keyof WearBonus, keyof ItemProposal>

/** Which bonus gives way first when a wearable costs more than the act allows: max health, then the stats, armour last. */
const REDUCE_ORDER: readonly (keyof WearBonus)[] = ['maxHp', 'wits', 'agility', 'might', 'armor']

/**
 * M22: a wearable's slot and bonuses, clamped to the act's `wear` budget (balance.ts): every
 * wearable class gets a slot (the proposed one, else slotFor's deterministic choice), each bonus is
 * 0..its max, and the total stays within the points (REDUCE_ORDER gives way first). Anything else
 * proposing a slot or a wear bonus loses it (reported as a clamp). Returns null for non-wearables.
 */
function clampWear(p: ItemProposal, cls: ItemClass, act: Act, s: ClampSink): Wear | null {
  const wearable = isWearableClass(cls)
  if (!wearable) {
    if (p.slot) s('slot', p.slot, null, `${cls} items are not worn (only armor, clothing and accessories)`)
    for (const k of ['might', 'agility', 'wits', 'maxHp'] as const) {
      const v = p[BONUS_FIELDS[k]]
      if (v !== undefined && Math.round(v) !== 0) s(BONUS_FIELDS[k], v, 0, `${cls} items give no ${k} bonus (only worn things do)`)
    }
    return null
  }
  const b = budgetFor(act).wear
  const max: WearBonus = { armor: b.armorMax, might: b.statMax, agility: b.statMax, wits: b.statMax, maxHp: b.maxHpMax }
  const bonus: WearBonus = { armor: 0, might: 0, agility: 0, wits: 0, maxHp: 0 }
  for (const k of REDUCE_ORDER) bonus[k] = num(p[BONUS_FIELDS[k]], 0, 0, max[k], BONUS_FIELDS[k], `act ${act} max ${max[k]} while worn`, s)
  if (wearPoints(bonus) > b.pointsMax) {
    const before = { ...bonus }
    for (const k of REDUCE_ORDER) {
      while (bonus[k] > 0 && wearPoints(bonus) > b.pointsMax) bonus[k] -= 1
    }
    for (const k of REDUCE_ORDER) {
      if (bonus[k] !== before[k]) s(BONUS_FIELDS[k], before[k], bonus[k], `act ${act}: a worn thing gives at most ${b.pointsMax} bonus points (max health counts half)`)
    }
  }
  const slot = p.slot ?? slotFor({ name: p.name, description: p.description, class: cls })
  return { slot, ...bonus }
}

/** Clamp proposed character stats to the act budget. Returns a full-HP stat block. */
export function clampStats(p: StatsProposal, act: Act, role: CharacterRole, sink: ClampSink, prefix = 'stats.'): StatBlock {
  const b = budgetFor(act).character
  const boss = role === 'boss'
  const hpMax = Math.round(b.maxHp * (boss ? BOSS_HP_MULTIPLIER : 1))
  const statMax = b.statMax + (boss ? 1 : 0)
  const s: ClampSink = (f, r, a, why) => sink(prefix + f, r, a, why)
  const why = `act ${act}${boss ? ' boss' : ''} budget`
  const maxHp = num(p.maxHp, 1, 1, hpMax, 'maxHp', `${why}: max ${hpMax}`, s)
  return {
    maxHp,
    hp: maxHp,
    might: num(p.might, 0, b.statMin, statMax, 'might', `${why}: ${b.statMin}..${statMax}`, s),
    agility: num(p.agility, 0, b.statMin, statMax, 'agility', `${why}: ${b.statMin}..${statMax}`, s),
    wits: num(p.wits, 0, b.statMin, statMax, 'wits', `${why}: ${b.statMin}..${statMax}`, s),
    armor: num(p.armor, 0, 0, b.armorMax, 'armor', `${why}: max ${b.armorMax}`, s),
    damage: clampDice(p.damage, b.damageAvgMax + (boss ? 1 : 0), 'damage', s),
  }
}
