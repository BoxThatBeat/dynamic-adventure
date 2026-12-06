import { describe, expect, it } from 'vitest'
import { Rng, averageDamage, diceNotation, parseDice, rollD20, rollDamage, seedRng, RngStateSchema } from '../index'

const draw = (seed: string, n: number) => {
  const rng = new Rng(seedRng(seed))
  return Array.from({ length: n }, () => rng.int(1, 20))
}

describe('seeded rng', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    expect(draw('alpha', 50)).toEqual(draw('alpha', 50))
    expect(draw('alpha', 50)).not.toEqual(draw('beta', 50))
  })

  it('continues identically after serialising its state through JSON', () => {
    const a = new Rng(seedRng('resume'))
    for (let i = 0; i < 17; i++) a.nextUint32()
    const stored = RngStateSchema.parse(JSON.parse(JSON.stringify(a.toState())))
    const b = new Rng(stored)
    expect(Array.from({ length: 20 }, () => b.int(1, 100))).toEqual(Array.from({ length: 20 }, () => a.int(1, 100)))
    expect(b.toState().draws).toBe(a.toState().draws)
  })

  it('stays within bounds and covers the range', () => {
    const rng = new Rng(seedRng('range'))
    const seen = new Set<number>()
    for (let i = 0; i < 2000; i++) {
      const v = rng.int(1, 6)
      expect(v).toBeGreaterThanOrEqual(1)
      expect(v).toBeLessThanOrEqual(6)
      seen.add(v)
    }
    expect(seen.size).toBe(6)
    const f = rng.next()
    expect(f).toBeGreaterThanOrEqual(0)
    expect(f).toBeLessThan(1)
  })

  it('stores state as four uint32s', () => {
    const s = seedRng('x')
    expect(s.state).toHaveLength(4)
    for (const v of s.state) expect(Number.isInteger(v) && v >= 0 && v <= 0xffffffff).toBe(true)
  })
})

describe('dice', () => {
  it('parses and formats notation', () => {
    expect(parseDice('2d6+1')).toEqual({ count: 2, sides: 6, bonus: 1 })
    expect(parseDice('d8')).toEqual({ count: 1, sides: 8, bonus: 0 })
    expect(parseDice('1d4-1')).toEqual({ count: 1, sides: 4, bonus: -1 })
    expect(parseDice('9d6')).toBeNull()
    expect(parseDice('banana')).toBeNull()
    expect(diceNotation({ count: 1, sides: 6, bonus: -2 })).toBe('1d6-2')
    expect(averageDamage({ count: 2, sides: 6, bonus: 1 })).toBe(8)
  })

  it('applies natural 20 / natural 1 rules on checks', () => {
    const rng = new Rng(seedRng('crit'))
    const easy = Array.from({ length: 400 }, () => rollD20(rng, { purpose: 'skill', actorId: 'player', label: 't', modifier: 30, target: 11 }))
    const hard = Array.from({ length: 400 }, () => rollD20(rng, { purpose: 'skill', actorId: 'player', label: 't', modifier: -50, target: 5 }))
    const nat1s = easy.filter((r) => r.dice[0] === 1)
    const nat20s = hard.filter((r) => r.dice[0] === 20)
    expect(nat1s.length).toBeGreaterThan(0)
    expect(nat20s.length).toBeGreaterThan(0)
    expect(nat1s.every((r) => r.success === false && r.critical === 'failure')).toBe(true)
    expect(nat20s.every((r) => r.success === true && r.critical === 'success')).toBe(true)
    expect(easy.filter((r) => r.dice[0] !== 1).every((r) => r.success)).toBe(true)
    expect(hard.filter((r) => r.dice[0] !== 20).every((r) => !r.success)).toBe(true)
  })

  it('rolls damage with doubled dice on crits and a minimum of 1', () => {
    const rng = new Rng(seedRng('dmg'))
    const crit = rollDamage(rng, { count: 1, sides: 6, bonus: 0 }, { actorId: 'p', label: 'x', doubleDice: true })
    expect(crit.dice).toHaveLength(2)
    const weak = rollDamage(rng, { count: 1, sides: 2, bonus: -5 }, { actorId: 'p', label: 'x' })
    expect(weak.total).toBe(1)
  })
})
