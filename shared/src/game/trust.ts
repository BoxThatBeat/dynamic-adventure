import { TRUST } from './balance'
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

export function priceModifier(trust: number): number {
  const raw = 1 - clampTrust(trust) / 200
  return Math.round(raw * 20) / 20
}

/** Gold actually charged for a list price at this trust. */
export function priceFor(listPrice: number, trust: number): number {
  return Math.max(0, Math.round(Math.max(0, listPrice) * priceModifier(trust)))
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
