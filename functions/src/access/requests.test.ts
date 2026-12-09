import { describe, expect, it } from 'vitest'
import { ACCESS_REQUEST_COOLOFF_MS } from '../config/limits'
import { inCoolOff, readCounters, requestSummary, requesterName, type StoredRequest } from './requests'

const NOW = Date.UTC(2026, 11, 9, 12)
const base: StoredRequest = { uid: 'u', email: 'u@example.com', name: null, note: '', status: 'pending', createdAtMs: NOW - 1000, updatedAtMs: NOW - 1000, decidedAtMs: null, decidedBy: null }

describe('access request helpers (M19)', () => {
  it('tells the sender pending / declined / revoked with the cool-off; an approved request is not reported', () => {
    expect(requestSummary(base)).toEqual({ status: 'pending', createdAtMs: NOW - 1000, decidedAtMs: null, retryAtMs: null })
    const declined = { ...base, status: 'declined' as const, decidedAtMs: NOW }
    expect(requestSummary(declined)).toEqual({ status: 'declined', createdAtMs: NOW - 1000, decidedAtMs: NOW, retryAtMs: NOW + ACCESS_REQUEST_COOLOFF_MS })
    expect(inCoolOff(declined, NOW + 1)).toBe(true)
    expect(inCoolOff(declined, NOW + ACCESS_REQUEST_COOLOFF_MS)).toBe(false)
    expect(requestSummary({ ...base, status: 'revoked', decidedAtMs: NOW })).toMatchObject({ status: 'revoked' })
    expect(requestSummary({ ...base, status: 'approved', decidedAtMs: NOW })).toBeNull()
    expect(inCoolOff(base, NOW)).toBe(false)
    expect(requestSummary(null)).toBeNull()
  })

  it('counts requests per UTC day and never reads junk as a number', () => {
    expect(readCounters({ day: '2026-12-09', createdToday: 4, pending: 3 }, NOW)).toEqual({ day: '2026-12-09', createdToday: 4, pending: 3 })
    expect(readCounters({ day: '2026-12-08', createdToday: 4, pending: 3 }, NOW)).toEqual({ day: '2026-12-09', createdToday: 0, pending: 3 })
    expect(readCounters({ createdToday: 'lots', pending: -2 }, NOW)).toEqual({ day: '2026-12-09', createdToday: 0, pending: 0 })
    expect(readCounters(undefined, NOW)).toEqual({ day: '2026-12-09', createdToday: 0, pending: 0 })
  })

  it('takes the display name from the token, cleaned', () => {
    expect(requesterName({ name: '  Ada‮ Lovelace\n' })).toBe('Ada Lovelace')
    expect(requesterName({ name: '​' })).toBeNull()
    expect(requesterName({})).toBeNull()
  })
})
