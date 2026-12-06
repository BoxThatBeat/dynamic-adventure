import { z } from 'zod'
import type { Rng } from './rng'

/** A dice expression like 2d6+1. */
export const DiceSpecSchema = z.object({
  count: z.int().min(1).max(4),
  sides: z.int().min(2).max(20),
  bonus: z.int().min(-5).max(10),
})
export type DiceSpec = z.infer<typeof DiceSpecSchema>

export const ROLL_PURPOSES = ['initiative', 'attack', 'damage', 'skill', 'flee'] as const
export const RollPurposeSchema = z.enum(ROLL_PURPOSES)
export type RollPurpose = z.infer<typeof RollPurposeSchema>

/** One resolved roll, as shown in the dice log. */
export const DiceRollSchema = z.object({
  purpose: RollPurposeSchema,
  /** 'player' or a character id. */
  actorId: z.string(),
  /** Short human label, e.g. "Attack with Rusty Sword". */
  label: z.string(),
  /** e.g. "1d20+3". */
  notation: z.string(),
  /** Individual die faces. */
  dice: z.array(z.int()),
  sides: z.int(),
  /** Sum of all flat modifiers. */
  modifier: z.int(),
  total: z.int(),
  /** DC or defence the total was compared against; null for damage/initiative. */
  target: z.int().nullable(),
  success: z.boolean().nullable(),
  /** Natural 20 / natural 1 on a d20 check. */
  critical: z.enum(['success', 'failure']).nullable(),
})
export type DiceRoll = z.infer<typeof DiceRollSchema>

export function diceNotation(spec: DiceSpec): string {
  const bonus = spec.bonus === 0 ? '' : spec.bonus > 0 ? `+${spec.bonus}` : `${spec.bonus}`
  return `${spec.count}d${spec.sides}${bonus}`
}

export function averageDamage(spec: DiceSpec): number {
  return (spec.count * (spec.sides + 1)) / 2 + spec.bonus
}

export function maxRoll(spec: DiceSpec): number {
  return spec.count * spec.sides + spec.bonus
}

/** Parse "2d6+1" / "d8" / "1d4-1". Returns null if unparsable or out of DiceSpec range. */
export function parseDice(text: string): DiceSpec | null {
  const m = /^\s*(\d*)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/i.exec(text)
  if (!m) return null
  const spec = {
    count: m[1] ? Number(m[1]) : 1,
    sides: Number(m[2]),
    bonus: m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0,
  }
  const parsed = DiceSpecSchema.safeParse(spec)
  return parsed.success ? parsed.data : null
}

export function rollDice(rng: Rng, count: number, sides: number): number[] {
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push(rng.int(1, sides))
  return out
}

export interface CheckOptions {
  purpose: RollPurpose
  actorId: string
  label: string
  modifier: number
  /** DC / defence. Omit for initiative. */
  target?: number
}

/** d20 + modifier vs target. Natural 20 always succeeds, natural 1 always fails. */
export function rollD20(rng: Rng, opts: CheckOptions): DiceRoll {
  const face = rng.int(1, 20)
  const total = face + opts.modifier
  const hasTarget = opts.target !== undefined
  const critical = face === 20 ? 'success' : face === 1 ? 'failure' : null
  let success: boolean | null = null
  if (hasTarget) success = critical === 'success' ? true : critical === 'failure' ? false : total >= opts.target!
  return {
    purpose: opts.purpose,
    actorId: opts.actorId,
    label: opts.label,
    notation: `1d20${opts.modifier === 0 ? '' : opts.modifier > 0 ? `+${opts.modifier}` : opts.modifier}`,
    dice: [face],
    sides: 20,
    modifier: opts.modifier,
    total,
    target: hasTarget ? opts.target! : null,
    success,
    critical: hasTarget || opts.purpose !== 'initiative' ? critical : null,
  }
}

/** Damage roll; `doubleDice` for critical hits. Minimum total 1. */
export function rollDamage(
  rng: Rng,
  spec: DiceSpec,
  opts: { actorId: string; label: string; extraModifier?: number; doubleDice?: boolean },
): DiceRoll {
  const count = spec.count * (opts.doubleDice ? 2 : 1)
  const dice = rollDice(rng, count, spec.sides)
  const modifier = spec.bonus + (opts.extraModifier ?? 0)
  const total = Math.max(1, dice.reduce((a, b) => a + b, 0) + modifier)
  return {
    purpose: 'damage',
    actorId: opts.actorId,
    label: opts.label,
    notation: diceNotation({ count, sides: spec.sides, bonus: modifier }),
    dice,
    sides: spec.sides,
    modifier,
    total,
    target: null,
    success: null,
    critical: null,
  }
}
