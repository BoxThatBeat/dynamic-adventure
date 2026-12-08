import { describe, expect, it } from 'vitest'
import { DAILY_STORYBOOK_LIMIT, DAILY_TURN_LIMIT } from '../config/limits'
import { allocateStorybook, consumeQuota, refundQuota, refundStorybook, utcDay } from './quota'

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

describe('daily storybook quota (M15)', () => {
  it('counts storybooks per UTC day next to the other counters, stops at the cap and refunds', () => {
    const raw = { day: '2026-12-06', turns: 9, images: { day: '2026-12-06', count: 3 } }
    expect(allocateStorybook(raw, day1)).toEqual({ granted: true, quota: { day: '2026-12-06', count: 1 } })
    const full = { ...raw, storybooks: { day: '2026-12-06', count: DAILY_STORYBOOK_LIMIT } }
    expect(allocateStorybook(full, day1)).toEqual({ granted: false, quota: { day: '2026-12-06', count: DAILY_STORYBOOK_LIMIT } })
    expect(allocateStorybook(full, day2)).toEqual({ granted: true, quota: { day: '2026-12-07', count: 1 } })
    expect(refundStorybook(full, '2026-12-06')).toEqual({ day: '2026-12-06', count: DAILY_STORYBOOK_LIMIT - 1 })
    expect(refundStorybook(full, '2026-12-05')).toBeNull()
    expect(refundStorybook(raw, '2026-12-06')).toBeNull()
  })
})
