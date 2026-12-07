import { CALLABLES } from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callableRequest } from '../../test/request'
import { setAllowlistLookup } from '../access/allowlist'
import * as exported from '../index'

/**
 * Structural guarantee for the guest list: every callable exported from src/index.ts (i.e. every
 * deployed one) is called as a stranger and must refuse with permission-denied / not_invited
 * before it parses input or touches Firestore. A new callable declared with plain `onCall`
 * instead of `playerCallable` fails here. The only exceptions are listed explicitly.
 */

/** Callables that do no work and read no player data, so strangers may call them. */
const UNGUARDED = new Set<string>([CALLABLES.ping, CALLABLES.getAccess])

type Callable = { run: (req: CallableRequest) => Promise<unknown>; __endpoint?: { callableTrigger?: unknown } }

const callables = Object.entries(exported as Record<string, unknown>).filter(
  (entry): entry is [string, Callable] => typeof entry[1] === 'function' && !!(entry[1] as unknown as Callable).__endpoint?.callableTrigger,
)
const guarded = callables.filter(([name]) => !UNGUARDED.has(name))

let lookup: ReturnType<typeof vi.fn<(id: string) => Promise<boolean>>>
beforeEach(() => {
  lookup = vi.fn<(id: string) => Promise<boolean>>(async (id) => id === 'player@example.com')
  setAllowlistLookup(lookup)
})
afterEach(() => setAllowlistLookup(null))

describe('every exported callable is behind the guest list', () => {
  it('finds all callables named in the shared CALLABLES list (and no others)', () => {
    expect(callables.map(([name]) => name).sort()).toEqual(Object.values(CALLABLES).sort())
    expect(guarded.length).toBeGreaterThanOrEqual(11)
  })

  it.each(guarded)('%s refuses callers who are not signed in', async (_name, fn) => {
    await expect(fn.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it.each(guarded)('%s refuses a verified Google account that is not on the list, before anything else', async (_name, fn) => {
    // Junk input on purpose: the guard must answer before input validation, rate limits or quotas.
    await expect(fn.run(callableRequest({ junk: true }, 'stranger', { email: 'stranger@example.com' }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited' },
    })
    expect(lookup).toHaveBeenCalledExactlyOnceWith('stranger@example.com')
  })

  it.each(guarded)('%s refuses an unverified or non-Google sign-in for a listed address', async (_name, fn) => {
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com', email_verified: false }))).rejects.toMatchObject({
      details: { reason: 'not_invited' },
    })
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com', firebase: { sign_in_provider: 'anonymous' } }))).rejects.toMatchObject({
      details: { reason: 'not_invited' },
    })
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each(guarded)('%s lets a listed player through to input validation', async (_name, fn) => {
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com' }))).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})

describe('getAccess', () => {
  const getAccess = exported.getAccess

  it('answers strangers without throwing, and needs sign-in', async () => {
    await expect(getAccess.run(callableRequest({}, 'stranger', { email: 'Stranger@Example.com' }))).resolves.toEqual({
      allowed: false,
      email: 'stranger@example.com',
      reason: 'not_invited',
    })
    await expect(getAccess.run(callableRequest({}, 'p', { email: 'player@example.com', email_verified: false }))).resolves.toMatchObject({
      allowed: false,
      reason: 'email_unverified',
    })
    await expect(getAccess.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('says yes to a listed player', async () => {
    await expect(getAccess.run(callableRequest({}, 'p', { email: 'Player@example.com' }))).resolves.toEqual({ allowed: true, email: 'player@example.com', reason: null })
  })
})
