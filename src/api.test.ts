import { beforeEach, describe, expect, it, vi } from 'vitest'

const callable = vi.fn<(data: unknown) => Promise<{ data: unknown }>>()
const httpsCallable = vi.fn<(functions: unknown, name: string, options?: unknown) => typeof callable>(() => callable)

vi.mock('firebase/functions', () => ({ httpsCallable }))
vi.mock('./firebase', () => ({ functions: { fake: true } }))

const api = await import('./api')
const { onNotInvited } = await import('./access/notInvited')

describe('callable wrappers', () => {
  beforeEach(() => {
    callable.mockReset()
    httpsCallable.mockClear()
  })

  it('calls the ping callable and validates the response', async () => {
    const data = { ok: true, uid: 'u1', echo: 'pong: hi', serverTime: '2026-12-06T00:00:00.000Z' }
    callable.mockResolvedValue({ data })
    await expect(api.ping({ message: 'hi' })).resolves.toEqual(data)
    expect(httpsCallable).toHaveBeenCalledWith({ fake: true }, 'ping', undefined)
    expect(callable).toHaveBeenCalledWith({ message: 'hi' })
  })

  it('rejects responses that break the shared contract', async () => {
    callable.mockResolvedValue({ data: { ok: true } })
    await expect(api.ping()).rejects.toThrow(/ok|uid|echo|serverTime/)
    callable.mockResolvedValue({ data: { n: 1 } })
    await expect(api.takeTurn({ adventureId: 'a1', text: 'look', orientation: 'portrait', expectedTurn: 0 })).rejects.toThrow(/expected/i)
  })

  it('story callables get a long timeout; others use the default', async () => {
    callable.mockResolvedValue({ data: { n: 1, turn: 1, narration: 'You look.', status: 'active' } })
    await expect(api.takeTurn({ adventureId: 'a1', text: 'look', orientation: 'portrait', expectedTurn: 0 })).resolves.toMatchObject({ turn: 1 })
    expect(httpsCallable).toHaveBeenLastCalledWith({ fake: true }, 'takeTurn', { timeout: 130_000 })
    callable.mockResolvedValue({ data: { adventureId: 'new-1' } })
    await api.createAdventure({ preset: 'noir', orientation: 'landscape' })
    expect(httpsCallable).toHaveBeenLastCalledWith({ fake: true }, 'createAdventure', { timeout: 130_000 })
    callable.mockResolvedValue({ data: { ok: true } })
    await api.renameAdventure({ adventureId: 'a1', title: 'New' })
    expect(httpsCallable).toHaveBeenLastCalledWith({ fake: true }, 'renameAdventure', undefined)
    callable.mockResolvedValue({ data: { n: null, status: 'rejected', reason: 'nope', narration: "That didn't work: nope." } })
    await expect(api.playerAction({ adventureId: 'a1', action: { kind: 'combat_flee' }, orientation: 'portrait' })).resolves.toMatchObject({ status: 'rejected' })
  })

  it('getAccess validates its answer; a not_invited refusal from any callable is reported and still thrown', async () => {
    callable.mockResolvedValue({ data: { allowed: false, email: 'player@example.com', reason: 'not_invited' } })
    await expect(api.getAccess()).resolves.toEqual({ allowed: false, email: 'player@example.com', reason: 'not_invited' })
    expect(httpsCallable).toHaveBeenLastCalledWith({ fake: true }, 'getAccess', undefined)

    const heard = vi.fn<(denial: string) => void>()
    const stop = onNotInvited(heard)
    const refusal = Object.assign(new Error('invite-only'), { code: 'functions/permission-denied', details: { reason: 'not_invited', denial: 'not_invited' } })
    callable.mockRejectedValue(refusal)
    await expect(api.renameAdventure({ adventureId: 'a1', title: 'x' })).rejects.toBe(refusal)
    expect(heard).toHaveBeenCalledWith('not_invited')
    callable.mockRejectedValue(Object.assign(new Error('slow down'), { code: 'functions/resource-exhausted', details: { reason: 'rate_limited' } }))
    await expect(api.getAllowances()).rejects.toThrow('slow down')
    expect(heard).toHaveBeenCalledOnce()
    stop()
  })
})
