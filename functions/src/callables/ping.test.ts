import type { CallableRequest } from 'firebase-functions/v2/https'
import { describe, expect, it } from 'vitest'
import { PingResponseSchema } from '@adventure/shared'
import { ping } from './ping'

function request(data: unknown, uid?: string): CallableRequest {
  return {
    data,
    rawRequest: {} as CallableRequest['rawRequest'],
    acceptsStreaming: false,
    ...(uid && { auth: { uid, token: { uid } as never, rawToken: 'test' } }),
  } as CallableRequest
}

describe('ping callable', () => {
  it('rejects unauthenticated callers', async () => {
    await expect(ping.run(request({}))).rejects.toMatchObject({ code: 'unauthenticated' })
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
