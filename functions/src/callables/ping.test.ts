import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PingResponseSchema } from '@adventure/shared'
import { callableRequest as request } from '../../test/request'
import { setAllowlistLookup } from '../access/allowlist'
import { ping } from './ping'

// M19: ping is behind the guard like every callable; these callers are owner-funded.
beforeAll(() => setAllowlistLookup(async () => true))
afterAll(() => setAllowlistLookup(null))

describe('ping callable', () => {
  it('rejects unauthenticated callers', async () => {
    await expect(ping.run(request({}))).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('refuses an account that is not let in (M19)', async () => {
    setAllowlistLookup(async () => null)
    await expect(ping.run(request({}, 'u1'))).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited' } })
    setAllowlistLookup(async () => true)
  })

  it('rejects invalid input', async () => {
    await expect(ping.run(request({ message: 42 }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(ping.run(request({ nope: true }, 'u1'))).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it('answers signed-in callers with a response matching the shared schema', async () => {
    const res = await ping.run(request({ message: 'hi' }, 'u1'))
    expect(PingResponseSchema.parse(res)).toMatchObject({ ok: true, uid: 'u1', echo: 'pong: hi' })
    expect((await ping.run(request(undefined, 'u2'))).echo).toBe('pong')
  })
})
