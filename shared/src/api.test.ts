import { describe, expect, it } from 'vitest'
import { PingRequestSchema, PingResponseSchema } from './api'
import { OWNER_FIELD, paths } from './firestore'

describe('ping schemas', () => {
  it('accepts an empty request and an optional message', () => {
    expect(PingRequestSchema.parse({})).toEqual({})
    expect(PingRequestSchema.parse({ message: 'hi' })).toEqual({ message: 'hi' })
  })

  it('rejects unknown keys and overlong messages', () => {
    expect(PingRequestSchema.safeParse({ extra: 1 }).success).toBe(false)
    expect(PingRequestSchema.safeParse({ message: 'x'.repeat(201) }).success).toBe(false)
  })

  it('validates responses', () => {
    const ok = { ok: true, uid: 'u1', echo: 'pong', serverTime: new Date(0).toISOString() }
    expect(PingResponseSchema.parse(ok)).toEqual(ok)
    expect(PingResponseSchema.safeParse({ ...ok, ok: false }).success).toBe(false)
  })
})

describe('firestore paths', () => {
  it('builds nested adventure paths', () => {
    expect(paths.room('a1', 'r1')).toBe('adventures/a1/rooms/r1')
    expect(paths.turn('a1', 3)).toBe('adventures/a1/turns/3')
    expect(OWNER_FIELD).toBe('ownerUid')
  })
})
