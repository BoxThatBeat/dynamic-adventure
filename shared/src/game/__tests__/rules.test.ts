import { describe, expect, it } from 'vitest'
import {
  applyTrustDelta,
  clampDice,
  clampItem,
  clampStats,
  priceFor,
  priceModifier,
  recipePairKey,
  trustEffects,
  trustTier,
  type Clamp,
} from '../index'

const sink = () => {
  const clamps: Clamp[] = []
  return { clamps, fn: (field: string, requested: Clamp['requested'], applied: Clamp['applied'], reason: string) => clamps.push({ field, requested, applied, reason }) }
}

describe('budget clamps', () => {
  it('reduces dice count, then bonus, then die size', () => {
    const s = sink()
    expect(clampDice({ count: 3, sides: 12 }, 4.5, 'd', s.fn)).toEqual({ count: 1, sides: 8, bonus: 0 })
    expect(clampDice({ count: 1, sides: 6, bonus: 5 }, 4.5, 'd', s.fn)).toEqual({ count: 1, sides: 6, bonus: 1 })
    expect(s.clamps.map((c) => [c.requested, c.applied])).toEqual([
      ['3d12', '1d8'],
      ['1d6+5', '1d6+1'],
    ])
    const quiet = sink()
    expect(clampDice({ count: 1, sides: 6, bonus: 1 }, 4.5, 'd', quiet.fn)).toEqual({ count: 1, sides: 6, bonus: 1 })
    expect(quiet.clamps).toEqual([])
  })

  it('clamps items by act and class', () => {
    const s = sink()
    const ctx = { id: 'item-1-x', act: 1 as const, turn: 0, origin: 'world' as const, keyId: null }
    const sword = clampItem(
      { name: 'Godslayer', description: '', class: 'weapon', tags: ['sharp'], spritePrompt: 's', damage: { count: 4, sides: 12, bonus: 10 }, attackBonus: 9, heal: 5 },
      ctx,
      s.fn,
    )
    expect(sword.attributes.damage).toEqual({ count: 1, sides: 8, bonus: 0 })
    expect(sword.attributes.attackBonus).toBe(1)
    expect(sword.attributes.heal).toBe(0)
    expect(sword.clamped).toBe(true)
    expect(s.clamps.map((c) => c.field)).toEqual(['damage', 'attackBonus', 'heal'])

    const late = clampItem({ name: 'Godslayer', description: '', class: 'weapon', tags: [], spritePrompt: 's', damage: { count: 4, sides: 12, bonus: 10 } }, { ...ctx, act: 3 }, sink().fn)
    expect(late.attributes.damage).toEqual({ count: 1, sides: 12, bonus: 2 })

    const potion = clampItem({ name: 'Elixir', description: '', class: 'consumable', tags: [], spritePrompt: 'p', heal: 99, uses: 10 }, ctx, sink().fn)
    expect(potion.attributes).toMatchObject({ heal: 6, uses: 3, damage: null })

    const key = clampItem({ name: 'Key', description: '', class: 'key', tags: [], spritePrompt: 'k', damage: { count: 1, sides: 4 } }, { ...ctx, keyId: 'key-a-b' }, sink().fn)
    expect(key.attributes.damage).toBeNull()
    expect(key.attributes.keyId).toBe('key-a-b')

    const plain = clampItem({ name: 'Stick', description: '', class: 'weapon', tags: [], spritePrompt: 's' }, ctx, sink().fn)
    expect(plain.attributes.damage).toEqual({ count: 1, sides: 4, bonus: 0 })
    expect(plain.clamped).toBe(false)
  })

  it('clamps stats with a boss allowance', () => {
    const s = sink()
    const big = { maxHp: 500, might: 9, agility: -9, wits: 2, armor: 9, damage: { count: 4, sides: 12 } }
    const a1 = clampStats(big, 1, 'enemy', s.fn)
    expect(a1).toMatchObject({ maxHp: 12, hp: 12, might: 2, agility: -2, wits: 2, armor: 1, damage: { count: 1, sides: 8, bonus: 0 } })
    const boss = clampStats(big, 3, 'boss', sink().fn)
    expect(boss.maxHp).toBe(51)
    expect(boss.might).toBe(5)
  })
})

describe('trust', () => {
  it('derives tiers, prices and tone', () => {
    expect(trustTier(-100)).toBe('hostile')
    expect(trustTier(-30)).toBe('distrustful')
    expect(trustTier(0)).toBe('neutral')
    expect(trustTier(25)).toBe('friendly')
    expect(trustTier(80)).toBe('devoted')
    expect(priceModifier(100)).toBe(0.5)
    expect(priceModifier(-100)).toBe(1.5)
    expect(priceModifier(0)).toBe(1)
    expect(priceFor(20, 60)).toBe(14)
    expect(trustEffects(80).willingness).toBe('eager')
    expect(trustEffects(80, true).tier).toBe('hostile')
    expect(trustEffects(-80).willingness).toBe('refuses')
  })

  it('caps deltas per call and bounds the total', () => {
    expect(applyTrustDelta(0, 50)).toEqual({ after: 20, applied: 20, cappedDelta: 20 })
    expect(applyTrustDelta(95, 10)).toEqual({ after: 100, applied: 5, cappedDelta: 10 })
    expect(applyTrustDelta(-95, -20).after).toBe(-100)
  })
})

describe('recipe pair key', () => {
  it('is order independent and normalised', () => {
    expect(recipePairKey('Torch', 'Rope')).toBe(recipePairKey('rope', 'TORCH'))
    expect(recipePairKey('Rusty  Iron-Sword!', 'oil')).toBe('oil__rusty-iron-sword')
    expect(recipePairKey('a', 'b')).not.toContain('/')
  })
})
