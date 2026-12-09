import { COLLECTIONS, ERROR_REASONS, allowlistId, type AccessDenial, type GetAccessResponse, type KeySummary } from '@adventure/shared'
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import { lookupKey } from '../byok/store'
import { db } from '../firebase'
import { requireAuth } from '../callables/util'

/**
 * The guest list (email allowlist): the only thing that stops a stranger with a Google account
 * from spending the owner's money. `allowlist/{lower-cased email}` in Firestore; the document may
 * be empty. The match is exact apart from letter case (see `allowlistId` in shared: Gmail dots
 * and +tags are not normalised).
 *
 * `requirePlayer` is the single server-side guard. Callables never call it directly: they are
 * declared with `playerCallable` (callables/player.ts), which runs it before the handler, so
 * the check happens before input parsing, rate-limit buckets or quota writes. A stranger costs
 * at most one Firestore read per call and never gets a per-user document.
 *
 * M18: someone who is not on the list but has stored their own Gemini key (and Google has not
 * refused it since) is let in too, as a key player: their model calls use only their key (see
 * gemini/resolve.ts). That costs a second read (`byokKeys/{uid}`, status only, never decrypted
 * here) for callers who are not on the list. Key access is not cached: removing a key, or Google
 * refusing it, locks the player out on the very next call on every instance.
 */

/**
 * Positive answers are cached in memory per function instance for this long, so a removal takes
 * effect within about a minute (each warm instance may still admit a removed player until its
 * cached entry expires). Negative answers are never cached: someone just added gets in at once.
 * Firestore rules (client reads) check the list on every request, without any delay.
 */
export const ALLOWLIST_CACHE_TTL_MS = 60_000
/** Cap on cached addresses per instance (the cache is simply emptied when full). */
const ALLOWLIST_CACHE_MAX = 1000

export type AllowlistMode = 'enforce' | 'bypass'

type Env = Record<string, string | undefined>

/**
 * Production always enforces. Only inside the Functions emulator (`FUNCTIONS_EMULATOR=true`) is
 * the list bypassed by default, so local play needs no setup; `EMULATOR_ENFORCE_ALLOWLIST=true`
 * turns enforcement on there (the browser e2e suite does). The variable is never read outside
 * the emulator, so it cannot switch enforcement off in a deployed function.
 */
export function allowlistMode(env: Env = process.env): AllowlistMode {
  if (env.FUNCTIONS_EMULATOR !== 'true') return 'enforce'
  return env.EMULATOR_ENFORCE_ALLOWLIST?.trim().toLowerCase() === 'true' ? 'enforce' : 'bypass'
}

/** How a caller was let in: the guest list (owner's key), their own key, or the emulator bypass. */
export type AccessVia = 'allowlist' | 'key' | 'bypass'

/** A caller the guard let in. Handlers pass it to `geminiForPlayer` to get the provider that pays. */
export interface Player {
  uid: string
  /** Lower-cased verified address (null only in emulator bypass mode without one). */
  email: string | null
  via: AccessVia
}

export type Identity = { ok: true; email: string } | { ok: false; reason: AccessDenial; email: string | null }

/**
 * The address to look up, from the verified ID token: it must carry an email, Google must have
 * verified it, and the sign-in must be Google (the only provider the app offers). Anything else
 * could let someone claim an address they do not own.
 */
export function identityOf(token: unknown): Identity {
  const t = (token ?? {}) as { email?: unknown; email_verified?: unknown; firebase?: { sign_in_provider?: unknown } }
  if (typeof t.email !== 'string' || !t.email.trim()) return { ok: false, reason: 'no_email', email: null }
  const email = allowlistId(t.email)
  if (t.email_verified !== true) return { ok: false, reason: 'email_unverified', email }
  if (t.firebase?.sign_in_provider !== 'google.com') return { ok: false, reason: 'wrong_provider', email }
  return { ok: true, email }
}

type Lookup = (id: string) => Promise<boolean>

const firestoreLookup: Lookup = async (id) => (await db().collection(COLLECTIONS.allowlist).doc(id).get()).exists

let lookup: Lookup = firestoreLookup
/** id → time the cached "listed" answer expires. Positive answers only. */
const cache = new Map<string, number>()

/**
 * Replace the Firestore lookup (tests only; `null` restores it). Clears the cache. Unit tests use
 * it to stay off Firestore; the older integration suites use it to admit their test players.
 */
export function setAllowlistLookup(fn: Lookup | null): void {
  lookup = fn ?? firestoreLookup
  cache.clear()
}

export function clearAllowlistCache(): void {
  cache.clear()
}

/**
 * Is this (already normalised) address on the list? Positive answers are cached for
 * ALLOWLIST_CACHE_TTL_MS, except inside the emulator, where every call reads the list so tests
 * see removals at once.
 */
export async function isListed(id: string, nowMs = Date.now(), env: Env = process.env): Promise<boolean> {
  const useCache = env.FUNCTIONS_EMULATOR !== 'true'
  const expires = cache.get(id)
  if (useCache && expires !== undefined && expires > nowMs) return true
  cache.delete(id)
  const listed = await lookup(id)
  if (listed && useCache) {
    if (cache.size >= ALLOWLIST_CACHE_MAX) cache.clear()
    cache.set(id, nowMs + ALLOWLIST_CACHE_TTL_MS)
  }
  return listed
}

const DENIAL_MESSAGES: Record<AccessDenial, (email: string | null) => string> = {
  not_invited: (email) => `This game is invite-only, and ${email ?? 'this account'} is not on the guest list. You can play with your own Gemini API key instead.`,
  key_invalid: () => 'Google no longer accepts the Gemini API key you added (it may have been deleted or restricted). Add a new key to keep playing; your adventures are safe.',
  no_email: () => 'This game is invite-only, and this sign-in has no email address to check against the guest list.',
  email_unverified: (email) => `This game is invite-only, and Google has not verified ${email ?? 'this address'}, so it cannot be checked against the guest list.`,
  wrong_provider: () => 'This game is invite-only and needs a Google sign-in to check the guest list.',
}

/** `permission-denied` with `details.reason = 'not_invited'` (plus the precise `denial`). */
export function notInvitedError(denial: AccessDenial, email: string | null): HttpsError {
  return new HttpsError('permission-denied', DENIAL_MESSAGES[denial](email), { reason: ERROR_REASONS.notInvited, denial })
}

export interface GuardDeps {
  nowMs?: number
  env?: Env
  /**
   * Also report the caller's stored key when they are on the list (getAccess shows it in
   * settings); the guard itself skips that read for listed players.
   */
  withKey?: boolean
}

export type Access = GetAccessResponse & { mode: AllowlistMode; via: AccessVia | null; key: KeySummary | null }

/** The caller's access, without throwing for strangers (used by `getAccess` and the guard). */
export async function accessOf(request: CallableRequest, deps: GuardDeps = {}): Promise<Access> {
  const env = deps.env ?? process.env
  const mode = allowlistMode(env)
  const identity = identityOf(request.auth?.token)
  const uid = request.auth?.uid ?? null
  if (mode === 'bypass') {
    const key = uid && deps.withKey ? await lookupKey(uid) : null
    return { allowed: true, email: identity.email, reason: null, via: 'bypass', key, mode }
  }
  // A key needs a verified Google sign-in too: the same identity rules as the list.
  if (!identity.ok || !uid) return { allowed: false, email: identity.email, reason: identity.ok ? 'not_invited' : identity.reason, via: null, key: null, mode }
  if (await isListed(identity.email, deps.nowMs ?? Date.now(), env)) {
    const key = deps.withKey ? await lookupKey(uid) : null
    return { allowed: true, email: identity.email, reason: null, via: 'allowlist', key, mode }
  }
  const key = await lookupKey(uid)
  if (key?.status === 'valid') return { allowed: true, email: identity.email, reason: null, via: 'key', key, mode }
  return { allowed: false, email: identity.email, reason: key ? 'key_invalid' : 'not_invited', via: null, key, mode }
}

/**
 * THE guard: returns the caller as a Player (uid, address, how they got in), or throws
 * `unauthenticated` (not signed in) or `permission-denied` / `not_invited` (not on the guest list
 * and no valid key of their own, or the token cannot be matched to an address safely). Runs before
 * anything else in every callable except `ping`, `getAccess` and the key callables.
 */
export async function requirePlayer(request: CallableRequest, deps: GuardDeps = {}): Promise<Player> {
  const uid = requireAuth(request)
  const access = await accessOf(request, deps)
  if (!access.allowed || !access.via) throw notInvitedError(access.reason ?? 'not_invited', access.email)
  return { uid, email: access.email, via: access.via }
}
