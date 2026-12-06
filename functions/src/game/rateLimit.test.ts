import { describe, expect, it } from 'vitest'
import { RATE_LIMITS } from '../config/limits'
import { allocateTts, refundTts } from './quota'
import { effectiveRule, takeToken, waitPhrase } from './rateLimit'
import { nextUtcMidnight, resetPhrase } from './store'

const rule = { burst: 3, refillMs: 1000 }

describe('takeToken (token bucket)', () => {
  it('allows a burst, then refuses with the wait until the next token', () => {
    let raw: unknown = undefined
    for (let i = 0; i < 3; i++) {
      const r = takeToken(raw, 10_000, rule)
      expect(r.ok).toBe(true)
      if (r.ok) raw = r.bucket
    }
    const refused = takeToken(raw, 10_000, rule)
    expect(refused).toEqual({ ok: false, retryAfterMs: 1000 })
    const partly = takeToken(raw, 10_400, rule)
    expect(partly).toEqual({ ok: false, retryAfterMs: 600 })
    expect(takeToken(raw, 11_000, rule).ok).toBe(true)
  })

  it('refills up to the burst only', () => {
    const r = takeToken({ tokens: 0, atMs: 0 }, 1_000_000, rule)
    expect(r).toEqual({ ok: true, bucket: { tokens: 2, atMs: 1_000_000 } })
  })

  it('never locks a player out on corrupt values or a clock that went backwards', () => {
    expect(takeToken({ tokens: 'x' }, 5, rule).ok).toBe(true)
    expect(takeToken({ tokens: 0, atMs: 99_999 }, 5, rule).ok).toBe(true)
    expect(takeToken(null, 5, rule).ok).toBe(true)
  })

  it('every callable limit allows normal play (at least two calls at once)', () => {
    for (const r of Object.values(RATE_LIMITS)) {
      expect(r.burst).toBeGreaterThanOrEqual(2)
      expect(r.refillMs).toBeGreaterThan(0)
    }
  })

  it('wait and reset phrases', () => {
    expect(waitPhrase(300)).toBe('a moment')
    expect(waitPhrase(2500)).toBe('3 seconds')
    expect(waitPhrase(120_000)).toBe('2 minutes')
    const now = Date.UTC(2026, 11, 6, 19, 0, 0)
    expect(nextUtcMidnight(now)).toBe(Date.UTC(2026, 11, 7))
    expect(resetPhrase(now)).toBe('midnight UTC, in 5 h 0 min')
  })
})

describe('voice quota', () => {
  const now = Date.UTC(2026, 11, 6, 12)
  it('grants all or nothing, resets each UTC day, refunds within the day', () => {
    expect(allocateTts(undefined, now, 2, 3)).toEqual({ granted: true, quota: { day: '2026-12-06', count: 2 } })
    expect(allocateTts({ tts: { day: '2026-12-06', count: 2 } }, now, 2, 3)).toEqual({ granted: false, quota: { day: '2026-12-06', count: 2 } })
    expect(allocateTts({ tts: { day: '2026-12-05', count: 3 } }, now, 1, 3).granted).toBe(true)
    expect(refundTts({ tts: { day: '2026-12-06', count: 2 } }, '2026-12-06', 1)).toEqual({ day: '2026-12-06', count: 1 })
    expect(refundTts({ tts: { day: '2026-12-07', count: 2 } }, '2026-12-06', 1)).toBeNull()
  })
})

describe('effectiveRule (emulator-only burst for the browser e2e suite)', () => {
  const turn = RATE_LIMITS.turn
  it('is the production rule outside the Functions emulator, even with the variable set', () => {
    expect(effectiveRule(turn, {})).toBe(turn)
    expect(effectiveRule(turn, { EMULATOR_RATE_LIMIT_BURST: '1000' })).toBe(turn)
    expect(effectiveRule(turn, { FUNCTIONS_EMULATOR: 'false', EMULATOR_RATE_LIMIT_BURST: '1000' })).toBe(turn)
  })

  it('is the production rule in the emulator when the variable is unset or not a positive integer', () => {
    for (const v of [undefined, '', 'lots', '-5', '2.5', '0']) expect(effectiveRule(turn, { FUNCTIONS_EMULATOR: 'true', EMULATOR_RATE_LIMIT_BURST: v })).toEqual(turn)
  })

  it('raises only the burst in the emulator, never lowers it, and keeps the refill rate', () => {
    expect(effectiveRule(turn, { FUNCTIONS_EMULATOR: 'true', EMULATOR_RATE_LIMIT_BURST: '1000' })).toEqual({ burst: 1000, refillMs: turn.refillMs })
    expect(effectiveRule(RATE_LIMITS.action, { FUNCTIONS_EMULATOR: 'true', EMULATOR_RATE_LIMIT_BURST: '2' })).toEqual(RATE_LIMITS.action)
  })
})
