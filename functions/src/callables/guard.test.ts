import { CALLABLES } from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callableRequest } from '../../test/request'
import { setAllowlistLookup } from '../access/allowlist'
import { setKeyLookup } from '../byok/store'
import * as exported from '../index'

/**
 * Structural guarantee for access (M19): every callable exported from src/index.ts (i.e. every
 * deployed one) is called as an unapproved account and must refuse with permission-denied before
 * it parses input or touches anything but the caller's own entry. Three kinds of guard:
 *  - PLAYER (`playerCallable` → requirePlayer): owner-funded, or approved with a working key;
 *  - MEMBER (`requireMember`): the key callables, owner-funded or approved with or without a key;
 *  - ADMIN (`adminCallable` → requireAdmin): an `admin: true` entry, read fresh on every call.
 * Only `getAccess` and `requestAccess` answer an unapproved account. A new callable declared with
 * plain `onCall` fails here (it is not in any list, so it is checked as a player callable).
 */

/** The only callables an unapproved account may use (they call no model and spend nothing). */
const OPEN = new Set<string>([CALLABLES.getAccess, CALLABLES.requestAccess])
/** Owner-funded or approved, key or not (M18 key callables). */
const MEMBER = new Set<string>([CALLABLES.setGeminiKey, CALLABLES.removeGeminiKey])
/** Admin only (M19). */
const ADMIN = new Set<string>([CALLABLES.adminListAccess, CALLABLES.adminDecideRequest, CALLABLES.adminSetFunding, CALLABLES.adminRevokeAccess])

type Callable = { run: (req: CallableRequest) => Promise<unknown>; __endpoint?: { callableTrigger?: unknown } }

const callables = Object.entries(exported as Record<string, unknown>).filter(
  (entry): entry is [string, Callable] => typeof entry[1] === 'function' && !!(entry[1] as unknown as Callable).__endpoint?.callableTrigger,
)
const closed = callables.filter(([name]) => !OPEN.has(name))
const guarded = callables.filter(([name]) => !OPEN.has(name) && !MEMBER.has(name) && !ADMIN.has(name))
const admins = callables.filter(([name]) => ADMIN.has(name))

/** Entries by address (raw data, as Firestore would return it). */
const ENTRIES: Record<string, Record<string, unknown>> = {
  'player@example.com': {},
  'approved@example.com': { funding: 'own', uid: 'appr' },
  'boss@example.com': { admin: true },
}
let lookup: ReturnType<typeof vi.fn<(id: string) => Promise<unknown>>>
let keyLookup: ReturnType<typeof vi.fn<(uid: string) => Promise<null>>>
beforeEach(() => {
  lookup = vi.fn<(id: string) => Promise<unknown>>(async (id) => ENTRIES[id] ?? null)
  setAllowlistLookup(lookup)
  // Nobody has a key of their own here (M18).
  keyLookup = vi.fn<(uid: string) => Promise<null>>(async () => null)
  setKeyLookup(keyLookup)
})
afterEach(() => {
  setAllowlistLookup(null)
  setKeyLookup(null)
})

describe('every exported callable is behind a guard (M19)', () => {
  it('finds all callables named in the shared CALLABLES list (and no others)', () => {
    expect(callables.map(([name]) => name).sort()).toEqual(Object.values(CALLABLES).sort())
    expect(guarded.length).toBeGreaterThanOrEqual(13)
    expect(closed.length).toBe(callables.length - 2)
  })

  it.each(closed)('%s refuses callers who are not signed in', async (_name, fn) => {
    await expect(fn.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it.each(closed)('%s refuses a verified Google account that is not approved, before anything else', async (name, fn) => {
    // Junk input on purpose: the guard must answer before input validation, rate limits or quotas.
    await expect(fn.run(callableRequest({ junk: true }, 'stranger', { email: 'stranger@example.com' }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: ADMIN.has(name) ? 'not_admin' : 'not_invited' },
    })
    // One read of their own entry; never their key, request or anything else.
    expect(lookup).toHaveBeenCalledExactlyOnceWith('stranger@example.com')
    expect(keyLookup).not.toHaveBeenCalled()
  })

  it.each(closed)('%s refuses an unverified or non-Google sign-in for a listed address', async (name, fn) => {
    const reason = ADMIN.has(name) ? 'not_admin' : 'not_invited'
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com', email_verified: false }))).rejects.toMatchObject({ details: { reason } })
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com', firebase: { sign_in_provider: 'anonymous' } }))).rejects.toMatchObject({
      details: { reason },
    })
    expect(lookup).not.toHaveBeenCalled()
    expect(keyLookup).not.toHaveBeenCalled()
  })

  it.each(guarded)('%s lets an owner-funded player through to input validation', async (_name, fn) => {
    await expect(fn.run(callableRequest({ junk: true }, 'p', { email: 'player@example.com' }))).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it.each(guarded)('%s refuses an approved own-key player who has no key yet (key_needed)', async (_name, fn) => {
    await expect(fn.run(callableRequest({ junk: true }, 'appr', { email: 'approved@example.com' }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'key_needed' },
    })
  })

  it.each(guarded)('%s refuses an approval tied to another account (the address changed hands)', async (_name, fn) => {
    await expect(fn.run(callableRequest({ junk: true }, 'someone-else', { email: 'approved@example.com' }))).rejects.toMatchObject({
      details: { reason: 'not_invited', denial: 'not_invited' },
    })
  })

  it.each([...MEMBER])('%s lets an approved player without a key through (that is how they add one)', async (name) => {
    const fn = (exported as unknown as Record<string, Callable>)[name]!
    await expect(fn.run(callableRequest({ junk: true }, 'appr', { email: 'approved@example.com' }))).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it.each(admins)('%s refuses owner-funded and approved players who are not admin, and lets the admin through to input validation', async (_name, fn) => {
    for (const [uid, email] of [['p', 'player@example.com'], ['appr', 'approved@example.com']]) {
      await expect(fn.run(callableRequest({ junk: true }, uid, { email }))).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_admin' } })
    }
    await expect(fn.run(callableRequest({ junk: true }, 'boss', { email: 'boss@example.com' }))).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it.each(admins)('%s re-reads the admin flag on every call (never cached)', async (_name, fn) => {
    await fn.run(callableRequest({ junk: true }, 'boss', { email: 'boss@example.com' })).catch(() => null)
    await fn.run(callableRequest({ junk: true }, 'boss', { email: 'boss@example.com' })).catch(() => null)
    expect(lookup).toHaveBeenCalledTimes(2)
  })
})

describe('getAccess', () => {
  const getAccess = exported.getAccess

  it('answers strangers without throwing, and needs sign-in', async () => {
    // (Their request is read from Firestore, which unit tests do not have: covered in the integration suite.)
    await expect(getAccess.run(callableRequest({}, 'p', { email: 'player@example.com', email_verified: false }))).resolves.toMatchObject({
      allowed: false,
      reason: 'email_unverified',
      level: 'none',
      request: null,
    })
    await expect(getAccess.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('says yes to a listed player', async () => {
    await expect(getAccess.run(callableRequest({}, 'p', { email: 'Player@example.com' }))).resolves.toEqual({
      allowed: true,
      email: 'player@example.com',
      reason: null,
      via: 'allowlist',
      key: null,
      level: 'owner',
      admin: false,
      request: null,
      pendingRequests: null,
    })
  })

  it('an approved player without a key is told so (key screen), and is not asked for a request', async () => {
    await expect(getAccess.run(callableRequest({}, 'appr', { email: 'approved@example.com' }))).resolves.toEqual({
      allowed: false,
      email: 'approved@example.com',
      reason: 'key_needed',
      via: null,
      key: null,
      level: 'approved',
      admin: false,
      request: null,
      pendingRequests: null,
    })
  })
})

describe('which functions may see which secret (M18)', () => {
  type Endpoint = { __endpoint?: { secretEnvironmentVariables?: { key: string }[] } }
  const secretsOf = (name: string) => ((exported as Record<string, Endpoint>)[name]?.__endpoint?.secretEnvironmentVariables ?? []).map((s) => s.key).sort()
  const MODEL_CALLERS = ['createAdventure', 'takeTurn', 'craftItems', 'speakLine', 'getStorybook', 'generateAsset', 'generateTheme']

  it('only the functions that make model calls get GEMINI_API_KEY, and always with BYOK_ENCRYPTION_KEY', () => {
    for (const name of Object.keys(exported)) {
      const secrets = secretsOf(name)
      const expected = MODEL_CALLERS.includes(name) ? ['BYOK_ENCRYPTION_KEY', 'GEMINI_API_KEY'] : name === 'setGeminiKey' ? ['BYOK_ENCRYPTION_KEY'] : []
      expect({ name, secrets }).toEqual({ name, secrets: expected })
    }
  })

  it('the key callables need a sign-in, a verified Google identity and (M19) owner-funded or approved access', async () => {
    for (const name of [CALLABLES.setGeminiKey, CALLABLES.removeGeminiKey] as const) {
      await expect((exported as unknown as Record<string, Callable>)[name]!.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
    }
    await expect(exported.setGeminiKey.run(callableRequest({ key: 'x' }, 'p', { email: 'p@example.com', email_verified: false }))).rejects.toMatchObject({
      details: { reason: 'not_invited', denial: 'email_unverified' },
    })
    await expect(exported.setGeminiKey.run(callableRequest({ key: 'x' }, 'stranger', { email: 'stranger@example.com' }))).rejects.toMatchObject({
      details: { reason: 'not_invited', denial: 'not_invited' },
    })
  })
})
