import { beforeEach, describe, expect, it, vi } from 'vitest'

const callable = vi.fn<(data: unknown) => Promise<{ data: unknown }>>()
const httpsCallable = vi.fn<(functions: unknown, name: string) => typeof callable>(() => callable)

vi.mock('firebase/functions', () => ({ httpsCallable }))
vi.mock('./firebase', () => ({ functions: { fake: true } }))

const { ping } = await import('./api')

describe('api.ping', () => {
  beforeEach(() => {
    callable.mockReset()
    httpsCallable.mockClear()
  })

  it('calls the ping callable and validates the response', async () => {
    const data = { ok: true, uid: 'u1', echo: 'pong: hi', serverTime: '2026-12-06T00:00:00.000Z' }
    callable.mockResolvedValue({ data })
    await expect(ping({ message: 'hi' })).resolves.toEqual(data)
    expect(httpsCallable).toHaveBeenCalledWith({ fake: true }, 'ping')
    expect(callable).toHaveBeenCalledWith({ message: 'hi' })
  })

  it('rejects responses that break the shared contract', async () => {
    callable.mockResolvedValue({ data: { ok: true } })
    await expect(ping()).rejects.toThrow(/ok|uid|echo|serverTime/)
  })
})
