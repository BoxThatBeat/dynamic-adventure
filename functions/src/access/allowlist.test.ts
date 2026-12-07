import { afterEach, describe, expect, it, vi } from 'vitest'
import { callableRequest } from '../../test/request'
import { ALLOWLIST_CACHE_TTL_MS, accessOf, allowlistMode, identityOf, isListed, requirePlayer, setAllowlistLookup } from './allowlist'

const NOW = 1_800_000_000_000
const PROD = {}

/** A fake guest list; records every lookup. */
function guestList(...emails: string[]) {
  const entries = new Set(emails)
  const lookup = vi.fn<(id: string) => Promise<boolean>>(async (id) => entries.has(id))
  setAllowlistLookup(lookup)
  return { entries, lookup }
}

afterEach(() => setAllowlistLookup(null))

describe('allowlistMode', () => {
  it('always enforces outside the Functions emulator, whatever the env says', () => {
    expect(allowlistMode({})).toBe('enforce')
    expect(allowlistMode({ EMULATOR_ENFORCE_ALLOWLIST: 'false' })).toBe('enforce')
    expect(allowlistMode({ FUNCTIONS_EMULATOR: 'false', EMULATOR_ENFORCE_ALLOWLIST: 'false' })).toBe('enforce')
  })

  it('bypasses inside the emulator unless EMULATOR_ENFORCE_ALLOWLIST=true', () => {
    expect(allowlistMode({ FUNCTIONS_EMULATOR: 'true' })).toBe('bypass')
    expect(allowlistMode({ FUNCTIONS_EMULATOR: 'true', EMULATOR_ENFORCE_ALLOWLIST: 'no' })).toBe('bypass')
    expect(allowlistMode({ FUNCTIONS_EMULATOR: 'true', EMULATOR_ENFORCE_ALLOWLIST: 'true' })).toBe('enforce')
    expect(allowlistMode({ FUNCTIONS_EMULATOR: 'true', EMULATOR_ENFORCE_ALLOWLIST: ' TRUE ' })).toBe('enforce')
  })
})

describe('identityOf (ID-token claims)', () => {
  it('needs an email that Google verified, from a Google sign-in', () => {
    const google = { firebase: { sign_in_provider: 'google.com' } }
    expect(identityOf({ ...google, email: 'Player@Example.com', email_verified: true })).toEqual({ ok: true, email: 'player@example.com' })
    expect(identityOf({ ...google, email_verified: true })).toEqual({ ok: false, reason: 'no_email', email: null })
    expect(identityOf({ ...google, email: '  ', email_verified: true })).toMatchObject({ ok: false, reason: 'no_email' })
    expect(identityOf({ ...google, email: 'player@example.com', email_verified: false })).toMatchObject({ ok: false, reason: 'email_unverified' })
    expect(identityOf({ ...google, email: 'player@example.com', email_verified: 'true' })).toMatchObject({ ok: false, reason: 'email_unverified' })
    expect(identityOf({ ...google, email: 'player@example.com' })).toMatchObject({ ok: false, reason: 'email_unverified' })
    expect(identityOf({ email: 'player@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } })).toMatchObject({ ok: false, reason: 'wrong_provider' })
    expect(identityOf({ email: 'player@example.com', email_verified: true })).toMatchObject({ ok: false, reason: 'wrong_provider' })
    expect(identityOf(undefined)).toMatchObject({ ok: false, reason: 'no_email' })
  })
})

describe('requirePlayer (the guard)', () => {
  const deps = { nowMs: NOW, env: PROD }

  it('rejects callers who are not signed in', async () => {
    guestList('player@example.com')
    await expect(requirePlayer(callableRequest({}), deps)).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('rejects a token without an email, without reading the list', async () => {
    const { lookup } = guestList('player@example.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: undefined }), deps)).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'no_email' },
    })
    expect(lookup).not.toHaveBeenCalled()
  })

  it('rejects an unverified email even when it is listed', async () => {
    const { lookup } = guestList('player@example.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'player@example.com', email_verified: false }), deps)).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'email_unverified' },
    })
    expect(lookup).not.toHaveBeenCalled()
  })

  it('rejects a non-Google sign-in even when the email is listed', async () => {
    guestList('player@example.com')
    const token = { email: 'player@example.com', firebase: { sign_in_provider: 'password' } }
    await expect(requirePlayer(callableRequest({}, 'u1', token), deps)).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'wrong_provider' },
    })
  })

  it('rejects a verified Google account that is not listed, with a friendly message', async () => {
    const { lookup } = guestList('player@example.com')
    const err = await requirePlayer(callableRequest({}, 'u2', { email: 'stranger@example.com' }), deps).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited', denial: 'not_invited' } })
    expect((err as Error).message).toMatch(/invite-only.*stranger@example\.com.*not on the guest list/)
    expect(lookup).toHaveBeenCalledWith('stranger@example.com')
  })

  it('admits a listed player and returns their uid', async () => {
    guestList('player@example.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'player@example.com' }), deps)).resolves.toBe('u1')
  })

  it('matches case-insensitively (the token and the list are both lower-cased), and nothing else', async () => {
    const { lookup } = guestList('player@example.com', 'first.last@gmail.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'Player@EXAMPLE.com' }), deps)).resolves.toBe('u1')
    expect(lookup).toHaveBeenLastCalledWith('player@example.com')
    // Gmail dots and +tags are not normalised: exact address only.
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'firstlast@gmail.com' }), deps)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'first.last+game@gmail.com' }), deps)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'First.Last@Gmail.com' }), deps)).resolves.toBe('u3')
  })

  it('caches a positive answer briefly: a removal takes effect once the cache entry expires', async () => {
    const { entries, lookup } = guestList('player@example.com')
    const req = callableRequest({}, 'u1', { email: 'player@example.com' })
    await expect(requirePlayer(req, { nowMs: NOW, env: PROD })).resolves.toBe('u1')
    expect(lookup).toHaveBeenCalledTimes(1)
    entries.delete('player@example.com')
    // Within the TTL the cached "yes" still stands (no read).
    await expect(requirePlayer(req, { nowMs: NOW + ALLOWLIST_CACHE_TTL_MS - 1, env: PROD })).resolves.toBe('u1')
    expect(lookup).toHaveBeenCalledTimes(1)
    // After it, the list is read again and the removed player is refused.
    await expect(requirePlayer(req, { nowMs: NOW + ALLOWLIST_CACHE_TTL_MS, env: PROD })).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(ALLOWLIST_CACHE_TTL_MS).toBeLessThanOrEqual(5 * 60_000)
  })

  it('never caches a negative answer: someone just added gets in on their next call', async () => {
    const { entries, lookup } = guestList()
    const req = callableRequest({}, 'u4', { email: 'newcomer@example.com' })
    await expect(requirePlayer(req, deps)).rejects.toMatchObject({ code: 'permission-denied' })
    entries.add('newcomer@example.com')
    await expect(requirePlayer(req, deps)).resolves.toBe('u4')
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('in the emulator: bypassed by default; enforced (without the cache) with EMULATOR_ENFORCE_ALLOWLIST=true', async () => {
    const { entries, lookup } = guestList('player@example.com')
    const stranger = callableRequest({}, 'u2', { email: 'stranger@example.com' })
    await expect(requirePlayer(stranger, { nowMs: NOW, env: { FUNCTIONS_EMULATOR: 'true' } })).resolves.toBe('u2')
    expect(lookup).not.toHaveBeenCalled()
    const enforce = { nowMs: NOW, env: { FUNCTIONS_EMULATOR: 'true', EMULATOR_ENFORCE_ALLOWLIST: 'true' } }
    await expect(requirePlayer(stranger, enforce)).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    const player = callableRequest({}, 'u1', { email: 'player@example.com' })
    await expect(requirePlayer(player, enforce)).resolves.toBe('u1')
    entries.delete('player@example.com')
    await expect(requirePlayer(player, enforce)).rejects.toMatchObject({ details: { reason: 'not_invited' } })
  })
})

describe('accessOf / isListed', () => {
  it('reports the answer without throwing', async () => {
    guestList('player@example.com')
    await expect(accessOf(callableRequest({}, 'u1', { email: 'Player@example.com' }), { nowMs: NOW, env: PROD })).resolves.toEqual({
      allowed: true,
      email: 'player@example.com',
      reason: null,
      mode: 'enforce',
    })
    await expect(accessOf(callableRequest({}, 'u2', { email: 'stranger@example.com' }), { nowMs: NOW, env: PROD })).resolves.toMatchObject({
      allowed: false,
      email: 'stranger@example.com',
      reason: 'not_invited',
    })
  })

  it('a lookup failure is an error, never an admission', async () => {
    setAllowlistLookup(async () => {
      throw new Error('firestore down')
    })
    await expect(isListed('player@example.com', NOW, PROD)).rejects.toThrow('firestore down')
  })
})
