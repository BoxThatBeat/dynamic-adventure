import { afterEach, describe, expect, it, vi } from 'vitest'
import { callableRequest } from '../../test/request'
import type { KeySummary } from '@adventure/shared'
import { setKeyLookup } from '../byok/store'
import {
  ALLOWLIST_CACHE_TTL_MS,
  accessOf,
  allowlistMode,
  entryAdmits,
  identityOf,
  isListed,
  parseEntry,
  requireAdmin,
  requireMember,
  requirePlayer,
  setAllowlistLookup,
} from './allowlist'

const NOW = 1_800_000_000_000
const PROD = {}

/** M18: stored keys by uid (status only; the guard never decrypts). */
const keys = new Map<string, KeySummary>()
const keyLookup = vi.fn<(uid: string) => Promise<KeySummary | null>>(async (uid) => keys.get(uid) ?? null)
const summary = (status: KeySummary['status']): KeySummary => ({ last4: 'abcd', addedAtMs: NOW, lastValidatedAtMs: NOW, status, problem: null })

/** A fake guest list of owner-funded addresses; records every lookup. */
function guestList(...emails: string[]) {
  const entries = new Set(emails)
  const lookup = vi.fn<(id: string) => Promise<unknown>>(async (id) => entries.has(id))
  setAllowlistLookup(lookup)
  setKeyLookup(keyLookup)
  return { entries, lookup }
}

/** M19: entries with their fields (raw document data by address). */
function entryList(entries: Record<string, Record<string, unknown>>) {
  const lookup = vi.fn<(id: string) => Promise<unknown>>(async (id) => entries[id] ?? null)
  setAllowlistLookup(lookup)
  setKeyLookup(keyLookup)
  return { entries, lookup }
}

afterEach(() => {
  setAllowlistLookup(null)
  setKeyLookup(null)
  keys.clear()
  keyLookup.mockClear()
})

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
    expect((err as Error).message).toMatch(/invite-only.*stranger@example\.com.*not been let in.*ask the owner/)
    expect(lookup).toHaveBeenCalledWith('stranger@example.com')
  })

  it('admits a listed player and returns their uid', async () => {
    guestList('player@example.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'player@example.com' }), deps)).resolves.toMatchObject({ uid: 'u1' })
  })

  it('matches case-insensitively (the token and the list are both lower-cased), and nothing else', async () => {
    const { lookup } = guestList('player@example.com', 'first.last@gmail.com')
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'Player@EXAMPLE.com' }), deps)).resolves.toMatchObject({ uid: 'u1' })
    expect(lookup).toHaveBeenLastCalledWith('player@example.com')
    // Gmail dots and +tags are not normalised: exact address only.
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'firstlast@gmail.com' }), deps)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'first.last+game@gmail.com' }), deps)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(requirePlayer(callableRequest({}, 'u3', { email: 'First.Last@Gmail.com' }), deps)).resolves.toMatchObject({ uid: 'u3' })
  })

  it('caches a positive answer briefly: a removal takes effect once the cache entry expires', async () => {
    const { entries, lookup } = guestList('player@example.com')
    const req = callableRequest({}, 'u1', { email: 'player@example.com' })
    await expect(requirePlayer(req, { nowMs: NOW, env: PROD })).resolves.toMatchObject({ uid: 'u1' })
    expect(lookup).toHaveBeenCalledTimes(1)
    entries.delete('player@example.com')
    // Within the TTL the cached "yes" still stands (no read).
    await expect(requirePlayer(req, { nowMs: NOW + ALLOWLIST_CACHE_TTL_MS - 1, env: PROD })).resolves.toMatchObject({ uid: 'u1' })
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
    await expect(requirePlayer(req, deps)).resolves.toMatchObject({ uid: 'u4' })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('in the emulator: bypassed by default; enforced (without the cache) with EMULATOR_ENFORCE_ALLOWLIST=true', async () => {
    const { entries, lookup } = guestList('player@example.com')
    const stranger = callableRequest({}, 'u2', { email: 'stranger@example.com' })
    await expect(requirePlayer(stranger, { nowMs: NOW, env: { FUNCTIONS_EMULATOR: 'true' } })).resolves.toMatchObject({ uid: 'u2' })
    expect(lookup).not.toHaveBeenCalled()
    const enforce = { nowMs: NOW, env: { FUNCTIONS_EMULATOR: 'true', EMULATOR_ENFORCE_ALLOWLIST: 'true' } }
    await expect(requirePlayer(stranger, enforce)).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    const player = callableRequest({}, 'u1', { email: 'player@example.com' })
    await expect(requirePlayer(player, enforce)).resolves.toMatchObject({ uid: 'u1' })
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
      via: 'allowlist',
      key: null,
      level: 'owner',
      admin: false,
      mode: 'enforce',
    })
    await expect(accessOf(callableRequest({}, 'u2', { email: 'stranger@example.com' }), { nowMs: NOW, env: PROD })).resolves.toMatchObject({
      allowed: false,
      email: 'stranger@example.com',
      reason: 'not_invited',
    })
  })

  it('a listed player does not cost a key read unless asked (getAccess asks)', async () => {
    guestList('player@example.com')
    keys.set('u1', summary('valid'))
    await accessOf(callableRequest({}, 'u1', { email: 'player@example.com' }), { nowMs: NOW, env: PROD })
    expect(keyLookup).not.toHaveBeenCalled()
    await expect(accessOf(callableRequest({}, 'u1', { email: 'player@example.com' }), { nowMs: NOW, env: PROD, withKey: true })).resolves.toMatchObject({
      via: 'allowlist',
      key: { last4: 'abcd' },
    })
  })

  it('a lookup failure is an error, never an admission', async () => {
    setAllowlistLookup(async () => {
      throw new Error('firestore down')
    })
    await expect(isListed('player@example.com', NOW, PROD)).rejects.toThrow('firestore down')
  })
})

describe('M19: approved people play on their own key; nobody else gets in with a key', () => {
  const ok = { nowMs: NOW, env: PROD }

  it('reads an entry the way the rules do, failing closed on anything unexpected', () => {
    expect(parseEntry({})).toEqual({ funding: 'owner', uid: null, admin: false })
    expect(parseEntry({ note: 'from the script', addedAtMs: 1 })).toEqual({ funding: 'owner', uid: null, admin: false })
    expect(parseEntry({ funding: 'owner', admin: true })).toEqual({ funding: 'owner', uid: null, admin: true })
    expect(parseEntry({ funding: 'own', uid: 'u1' })).toEqual({ funding: 'own', uid: 'u1', admin: false })
    expect(parseEntry({ uid: null })).toEqual({ funding: 'owner', uid: null, admin: false })
    expect(parseEntry({ admin: 'true' })).toMatchObject({ admin: false })
    // Unknown funding, a null funding or a non-string uid admit nobody.
    expect(parseEntry({ funding: 'onw' })).toBeNull()
    expect(parseEntry({ funding: null })).toBeNull()
    expect(parseEntry({ uid: 42 })).toBeNull()
    expect(parseEntry({ uid: '' })).toBeNull()
    expect(parseEntry(null)).toBeNull()
    expect(parseEntry(undefined)).toBeNull()
    expect(entryAdmits(parseEntry({ uid: 'u1' }), 'u1')).toBe(true)
    expect(entryAdmits(parseEntry({ uid: 'u1' }), 'u2')).toBe(false)
    expect(entryAdmits(parseEntry({}), 'anyone')).toBe(true)
  })

  it('admits an approved person with a stored, valid key, as a key player', async () => {
    entryList({ 'keyed@example.com': { funding: 'own', uid: 'u7' } })
    keys.set('u7', summary('valid'))
    await expect(requirePlayer(callableRequest({}, 'u7', { email: 'keyed@example.com' }), ok)).resolves.toEqual({ uid: 'u7', email: 'keyed@example.com', via: 'key' })
  })

  it('an approved person without a key is told to add one (key_needed); a refused key is key_invalid', async () => {
    entryList({ 'keyed@example.com': { funding: 'own', uid: 'u7' } })
    await expect(requirePlayer(callableRequest({}, 'u7', { email: 'keyed@example.com' }), ok)).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'key_needed' },
    })
    keys.set('u7', summary('invalid'))
    await expect(requirePlayer(callableRequest({}, 'u7', { email: 'keyed@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'key_invalid' } })
  })

  it('a key alone lets nobody in (M18 let strangers in with a key; M19 does not), and is not even looked at', async () => {
    entryList({})
    keys.set('u8', summary('valid'))
    await expect(requirePlayer(callableRequest({}, 'u8', { email: 'stranger@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'not_invited' } })
    await expect(accessOf(callableRequest({}, 'u8', { email: 'stranger@example.com' }), { ...ok, withKey: true })).resolves.toMatchObject({ level: 'none', key: null })
    expect(keyLookup).not.toHaveBeenCalled()
  })

  it('an approval is tied to the account that asked: another account with the same address gets nothing', async () => {
    entryList({ 'friend@example.com': { funding: 'owner', uid: 'u-friend' } })
    await expect(requirePlayer(callableRequest({}, 'u-friend', { email: 'friend@example.com' }), ok)).resolves.toMatchObject({ via: 'allowlist' })
    await expect(requirePlayer(callableRequest({}, 'u-other', { email: 'friend@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'not_invited' } })
    await expect(requireMember(callableRequest({}, 'u-other', { email: 'friend@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'not_invited' } })
  })

  it('an entry with a funding value nobody understands admits nobody', async () => {
    entryList({ 'typo@example.com': { funding: 'mine' } })
    await expect(requirePlayer(callableRequest({}, 'u1', { email: 'typo@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'not_invited' } })
  })

  it('owner-funded with a stored key: the owner key pays (their key is unused), and no key read unless asked', async () => {
    guestList('both@example.com')
    keys.set('u9', summary('valid'))
    await expect(requirePlayer(callableRequest({}, 'u9', { email: 'both@example.com' }), ok)).resolves.toMatchObject({ via: 'allowlist' })
    expect(keyLookup).not.toHaveBeenCalled()
  })

  it('a cached copy is never trusted to refuse: switched to the owner key, they get in at once', async () => {
    const { entries, lookup } = entryList({ 'sw@example.com': { funding: 'own', uid: 'u5' } })
    keys.set('u5', summary('valid'))
    const req = callableRequest({}, 'u5', { email: 'sw@example.com' })
    await expect(requirePlayer(req, ok)).resolves.toMatchObject({ via: 'key' })
    // They remove their key and the admin switches them to the owner's key in the same minute.
    keys.delete('u5')
    entries['sw@example.com'] = { funding: 'owner', uid: 'u5' }
    await expect(requirePlayer(req, { ...ok, nowMs: NOW + 1 })).resolves.toMatchObject({ via: 'allowlist' })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('key access is never cached: a removed key locks the player out on the next call', async () => {
    entryList({ 'keyed@example.com': { funding: 'own', uid: 'u7' } })
    keys.set('u7', summary('valid'))
    const req = callableRequest({}, 'u7', { email: 'keyed@example.com' })
    await expect(requirePlayer(req, ok)).resolves.toMatchObject({ via: 'key' })
    keys.delete('u7')
    await expect(requirePlayer(req, { ...ok, nowMs: NOW + 1 })).rejects.toMatchObject({ details: { denial: 'key_needed' } })
  })

  it('requireMember: owner-funded and approved (with or without a key) pass; nobody else, and never an unverified sign-in', async () => {
    entryList({ 'a@example.com': {}, 'b@example.com': { funding: 'own', uid: 'ub' } })
    await expect(requireMember(callableRequest({}, 'ua', { email: 'a@example.com' }), ok)).resolves.toMatchObject({ level: 'owner' })
    await expect(requireMember(callableRequest({}, 'ub', { email: 'b@example.com' }), ok)).resolves.toMatchObject({ level: 'approved' })
    await expect(requireMember(callableRequest({}, 'uc', { email: 'c@example.com' }), ok)).rejects.toMatchObject({ details: { denial: 'not_invited' } })
    await expect(requireMember(callableRequest({}, 'ua', { email: 'a@example.com', email_verified: false }), ok)).rejects.toMatchObject({ details: { denial: 'email_unverified' } })
  })

  it('requireAdmin: only an admin entry for this account, read on every call (no cache, not even in the emulator bypass)', async () => {
    const { entries, lookup } = entryList({ 'boss@example.com': { admin: true }, 'p@example.com': {}, 'tied@example.com': { admin: true, uid: 'u-tied' } })
    const boss = callableRequest({}, 'u-boss', { email: 'Boss@example.com' })
    await expect(requireAdmin(boss)).resolves.toEqual({ uid: 'u-boss', email: 'boss@example.com' })
    await expect(requireAdmin(callableRequest({}, 'u-p', { email: 'p@example.com' }))).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_admin' } })
    await expect(requireAdmin(callableRequest({}, 'u-x', { email: 'tied@example.com' }))).rejects.toMatchObject({ details: { reason: 'not_admin' } })
    await expect(requireAdmin(callableRequest({}, 'u-boss', { email: 'boss@example.com', email_verified: false }))).rejects.toMatchObject({ details: { reason: 'not_admin' } })
    await expect(requireAdmin(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
    entries['boss@example.com'] = {}
    await expect(requireAdmin(boss)).rejects.toMatchObject({ details: { reason: 'not_admin' } })
    const before = lookup.mock.calls.length
    const saved = process.env.FUNCTIONS_EMULATOR
    process.env.FUNCTIONS_EMULATOR = 'true'
    try {
      await expect(requireAdmin(boss)).rejects.toMatchObject({ details: { reason: 'not_admin' } })
    } finally {
      if (saved === undefined) delete process.env.FUNCTIONS_EMULATOR
      else process.env.FUNCTIONS_EMULATOR = saved
    }
    expect(lookup.mock.calls.length).toBe(before + 1)
  })

  it('isListed answers for an account when given one', async () => {
    entryList({ 'friend@example.com': { uid: 'u-friend' } })
    await expect(isListed('friend@example.com', NOW, PROD, 'u-friend')).resolves.toBe(true)
    await expect(isListed('friend@example.com', NOW, PROD, 'u-other')).resolves.toBe(false)
  })
})
