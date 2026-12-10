import { TRUST, buyPercent, buyPrice } from './balance'
import { clampInt } from './util'

export const TRUST_TIERS = ['hostile', 'distrustful', 'neutral', 'friendly', 'devoted'] as const
export type TrustTier = (typeof TRUST_TIERS)[number]
export type Willingness = 'refuses' | 'reluctant' | 'willing' | 'eager'

export interface TrustEffects {
  trust: number
  tier: TrustTier
  /** Multiply list prices by this (0.5 at trust 100 … 1.5 at trust -100). */
  priceModifier: number
  /** Whether they will help the player when asked. */
  willingness: Willingness
  /** Short tone for dialogue prompts and TTS style. */
  toneHint: string
}

export function clampTrust(value: number): number {
  return clampInt(value, TRUST.min, TRUST.max)
}

export function trustTier(trust: number): TrustTier {
  const t = clampTrust(trust)
  if (t >= TRUST.tiers.devoted) return 'devoted'
  if (t >= TRUST.tiers.friendly) return 'friendly'
  if (t >= TRUST.tiers.neutral) return 'neutral'
  if (t >= TRUST.tiers.distrustful) return 'distrustful'
  return 'hostile'
}

const TONE: Record<TrustTier, string> = {
  hostile: 'cold and threatening; refuses to cooperate',
  distrustful: 'guarded and curt; suspects the player',
  neutral: 'polite but reserved',
  friendly: 'warm and open; offers small favours',
  devoted: 'affectionate and loyal; goes out of their way to help',
}

const WILLINGNESS: Record<TrustTier, Willingness> = {
  hostile: 'refuses',
  distrustful: 'reluctant',
  neutral: 'reluctant',
  friendly: 'willing',
  devoted: 'eager',
}

/** Multiplier on an item's value when buying from someone at this trust (balance.ts buyPercent). */
export function priceModifier(trust: number): number {
  return buyPercent(trust) / 100
}

/** Gold a trader charges for an item worth `listPrice` (M21: balance.ts buyPrice, the trade panel's price). */
export function priceFor(listPrice: number, trust: number): number {
  return buyPrice(listPrice, trust)
}

export function trustEffects(trust: number, hostile = false): TrustEffects {
  const t = clampTrust(trust)
  const tier = hostile ? 'hostile' : trustTier(t)
  return {
    trust: t,
    tier,
    priceModifier: priceModifier(t),
    willingness: WILLINGNESS[tier],
    toneHint: TONE[tier],
  }
}

/** Apply a requested change with the per-call cap and the global bounds. */
export function applyTrustDelta(current: number, requested: number): { after: number; applied: number; cappedDelta: number } {
  const cappedDelta = clampInt(requested, -TRUST.maxDeltaPerCall, TRUST.maxDeltaPerCall)
  const after = clampTrust(current + cappedDelta)
  return { after, applied: after - current, cappedDelta }
}

/**
 * Plain-words summary of a trust change (for the log and the narrator: no raw numbers).
 * e.g. "Mira warms to you (you returned her ring); Mira is now friendly."
 */
export function trustChangeSummary(name: string, before: number, after: number, reason: string, tierAfter: TrustTier = trustTier(after)): string {
  const diff = after - before
  const verb =
    diff === 0 ? 'feels the same about you' : diff > 0 ? (diff >= 10 ? 'warms to you a lot' : 'warms to you') : diff <= -10 ? 'trusts you much less' : 'trusts you less'
  const tierBefore = trustTier(before)
  const shift = tierAfter !== tierBefore ? `; ${name} is now ${ATTITUDE_WORD[tierAfter].toLowerCase()}` : ''
  return `${name} ${verb} (${reason})${shift}.`
}

/** One-word attitude shown to the player (never the raw score). */
export const ATTITUDE_WORD: Record<TrustTier, string> = {
  hostile: 'Hostile',
  distrustful: 'Wary',
  neutral: 'Neutral',
  friendly: 'Friendly',
  devoted: 'Devoted',
}

const WILLINGNESS_PHRASE: Record<Willingness, string> = {
  refuses: "Won't help you",
  reluctant: 'Needs convincing to help',
  willing: 'Glad to help',
  eager: 'Eager to help',
}

export interface Attitude {
  tier: TrustTier
  /** One word: Hostile, Wary, Neutral, Friendly, Devoted. */
  word: string
  /** How willing they are to help, in words. */
  help: string
  /** Merchants only: how their prices feel to the player; null for others. */
  prices: string | null
  /** 0..4, for a five-step meter (hostile .. devoted). */
  level: number
  mood: 'bad' | 'neutral' | 'good'
}

/** Light-touch disposition for the UI, derived from trustEffects (no numbers exposed). */
export function attitudeOf(c: { trust: number; hostile: boolean; role: string }): Attitude {
  const fx = trustEffects(c.trust, c.hostile)
  const level = TRUST_TIERS.indexOf(fx.tier)
  let prices: string | null = null
  if (c.role === 'merchant') {
    prices = fx.priceModifier <= 0.9 ? 'Gives you a discount' : fx.priceModifier >= 1.1 ? 'Charges you extra' : 'Fair prices'
  }
  return {
    tier: fx.tier,
    word: ATTITUDE_WORD[fx.tier],
    help: WILLINGNESS_PHRASE[fx.willingness],
    prices,
    level,
    mood: level <= 1 ? 'bad' : level >= 3 ? 'good' : 'neutral',
  }
}
