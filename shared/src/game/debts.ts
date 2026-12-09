import { rulesFor } from './balance'
import { objectiveDebts, type Debt } from './objectives'
import type { Act, Adventure, World } from './state'
import type { StatsProposal, ToolArgs } from './tools'

/**
 * Everything the story owes the player (M13), on the M11 debt machinery: the things open quest
 * steps need (objectives.ts objectiveDebts), the act's fights (ENCOUNTERS) and a trader (TRADER).
 * Each has a due turn the storyteller is told; DEBT.graceTurns later the engine places it itself at
 * the start of a turn (engine.ts placeOverdueDebts). None of them can fail or block the player:
 * fights and the trader gate nothing, and an engine placement that is impossible simply waits.
 * M17: the engine has no stock characters; a new foe or trader is written by the storyteller in a
 * dedicated call (CastRequest / OwedCast below).
 */

/** The next fight the current act still owes (the `index`-th of `of`, 0-based). */
export interface EncounterDebt {
  kind: 'encounter'
  dueTurn: number
  placeTurn: number
  index: number
  of: number
}

/** Nobody who buys and sells is in the story. */
export interface TraderDebt {
  kind: 'trader'
  dueTurn: number
  placeTurn: number
}

export type StoryDebt = Debt | EncounterDebt | TraderDebt

/** Fights that started in the current act. */
export function fightsThisAct(adv: Pick<Adventure, 'act' | 'encounters'>): number {
  return (adv.encounters ?? []).filter((e) => e.act === adv.act).length
}

export function encounterDebt(adv: Pick<Adventure, 'act' | 'actStartedTurn' | 'encounters' | 'pacingProfile' | 'status'>): EncounterDebt | null {
  const rules = rulesFor(adv)
  if (!rules.encounters || adv.status !== 'active') return null
  const due = rules.encounters.dueTurns[adv.act]
  const n = fightsThisAct(adv)
  if (n >= due.length) return null
  const dueTurn = adv.actStartedTurn + due[n]!
  return { kind: 'encounter', dueTurn, placeTurn: dueTurn + rules.debt.graceTurns, index: n, of: due.length }
}

/** Someone in the story who buys and sells: an active, non-hostile merchant anywhere. */
export function hasTrader(world: Pick<World, 'characters'>): boolean {
  return Object.values(world.characters).some((c) => c.role === 'merchant' && c.status === 'active' && !c.hostile)
}

export function traderDebt(world: World): TraderDebt | null {
  const adv = world.adventure
  const rules = rulesFor(adv)
  if (!rules.trader || adv.status !== 'active') return null
  const dueIn = rules.trader.dueTurns[adv.act]
  if (dueIn === null || hasTrader(world)) return null
  const dueTurn = adv.actStartedTurn + dueIn
  return { kind: 'trader', dueTurn, placeTurn: dueTurn + rules.debt.graceTurns }
}

/** Every outstanding debt: quest things first, then the trader, then the act's next fight. */
export function storyDebts(world: World): StoryDebt[] {
  const adv = world.adventure
  const out: StoryDebt[] = [...objectiveDebts(adv)]
  const trader = traderDebt(world)
  if (trader) out.push(trader)
  const fight = encounterDebt(adv)
  if (fight) out.push(fight)
  return out
}

// ---------------------------------------------------------------- what the engine stages (M17)

/**
 * Kinds of fight owed in turn (ambush, guard, beast, rival), so fights vary. The storyteller is
 * given the next kind as a hint, both in the turn context and in the dedicated call that writes an
 * overdue foe (M17).
 */
export const ENCOUNTER_KINDS = ['ambush', 'guard', 'beast', 'rival'] as const
export type EncounterKind = (typeof ENCOUNTER_KINDS)[number]

/** The kind of the act's next owed fight. */
export function nextEncounterKind(adv: Pick<Adventure, 'encounters'>): EncounterKind {
  return ENCOUNTER_KINDS[(adv.encounters ?? []).length % ENCOUNTER_KINDS.length]!
}

/**
 * The ceiling for a foe the engine stages for an overdue fight, per act: small on purpose. Combat
 * is swingy (a starting player at full health loses about 1 fight in 25 to the act-3 ceiling, and
 * more when hurt), and these are the fights the story owed but did not start itself, not its big
 * fights: act 1 5 HP and 1d4, act 2 8 HP and a stronger arm, act 3 10 HP with light armour. Tuned
 * by simulation (m13.test.ts "stays winnable"). M17: the foe itself is written by the storyteller;
 * its proposed numbers are clamped to the act budget like any spawned character, then to this.
 */
const FOE_STATS: Record<Act, StatsProposal> = {
  1: { maxHp: 5, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
  2: { maxHp: 8, might: 1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
  3: { maxHp: 10, might: 1, agility: 0, wits: 0, armor: 1, damage: { count: 1, sides: 4 } },
}

export function encounterFoeStats(act: Act): StatsProposal {
  const s = FOE_STATS[act]
  return { ...s, damage: { ...s.damage } }
}

/** A proposed stat block brought under the owed-fight ceiling of the act (lower numbers are kept). */
export function capFoeStats(p: StatsProposal, act: Act): StatsProposal {
  const c = FOE_STATS[act]
  const min = (v: number | undefined, max: number) => Math.min(Number.isFinite(v) ? (v as number) : max, max)
  const count = Math.max(1, min(p.damage.count, c.damage.count))
  const sides = Math.max(2, min(p.damage.sides, c.damage.sides))
  return {
    maxHp: Math.max(1, min(p.maxHp, c.maxHp)),
    might: min(p.might, c.might),
    agility: min(p.agility, c.agility),
    wits: min(p.wits, c.wits),
    armor: Math.max(0, min(p.armor, c.armor)),
    damage: { count, sides, bonus: Math.min(p.damage.bonus ?? 0, 0) },
  }
}

/** A trader the engine stages is no fighter: fixed modest numbers (the storyteller writes the rest). */
export const TRADER_STATS: StatsProposal = { maxHp: 8, might: 0, agility: 1, wits: 2, armor: 0, damage: { count: 1, sides: 3 } }

/**
 * M17 (no preset characters): when an owed fight or the owed trader is overdue and someone new is
 * needed, the engine cannot write them itself. It reports what it needs (`castWanted` on
 * startTurn's result); the turn pipeline then asks the storyteller, in a dedicated call, to create
 * exactly that character for this story and room, and runs startTurn again with the answer
 * (`EngineOptions.cast`). With no usable answer nothing is staged and the debt stays owed.
 */
export type CastRequest =
  | { kind: 'foe'; encounter: EncounterKind; act: Act; roomId: string; index: number; of: number }
  | { kind: 'trader'; act: Act; roomId: string }

/** Who the storyteller created for this turn's CastRequest: spawn_character arguments (validated by the caller). */
export interface OwedCast {
  foe?: ToolArgs<'spawn_character'>
  trader?: ToolArgs<'spawn_character'>
}
