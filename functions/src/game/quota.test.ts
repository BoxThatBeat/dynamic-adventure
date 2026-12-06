import { describe, expect, it } from 'vitest'
import { DAILY_TURN_LIMIT } from '../config/limits'
import { consumeQuota, refundQuota, utcDay } from './quota'

const day1 = Date.UTC(2026, 11, 6, 23, 59)
const day2 = Date.UTC(2026, 11, 7, 0, 1)

describe('daily turn quota', () => {
  it('counts up from nothing and resets on a new UTC day', () => {
    expect(consumeQuota(undefined, day1)).toEqual({ ok: true, quota: { day: '2026-12-06', turns: 1 } })
    expect(consumeQuota({ day: '2026-12-06', turns: 5 }, day1)).toEqual({ ok: true, quota: { day: '2026-12-06', turns: 6 } })
    expect(consumeQuota({ day: '2026-12-06', turns: 5 }, day2)).toEqual({ ok: true, quota: { day: '2026-12-07', turns: 1 } })
    expect(utcDay(day2)).toBe('2026-12-07')
  })

  it('refuses at the limit (single constant)', () => {
    expect(consumeQuota({ day: '2026-12-06', turns: DAILY_TURN_LIMIT }, day1).ok).toBe(false)
    expect(consumeQuota({ day: '2026-12-06', turns: 2 }, day1, 2).ok).toBe(false)
    expect(consumeQuota({ day: '2026-12-06', turns: 1 }, day1, 2).ok).toBe(true)
  })

  it('refunds only within the same day and never below zero', () => {
    expect(refundQuota({ day: '2026-12-06', turns: 3 }, '2026-12-06')).toEqual({ day: '2026-12-06', turns: 2 })
    expect(refundQuota({ day: '2026-12-07', turns: 3 }, '2026-12-06')).toBeNull()
    expect(refundQuota({ day: '2026-12-06', turns: 0 }, '2026-12-06')).toBeNull()
    expect(refundQuota('garbage', '2026-12-06')).toBeNull()
  })
})
