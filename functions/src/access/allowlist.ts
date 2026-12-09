import {
  COLLECTIONS,
  ERROR_REASONS,
  allowlistId,
  type AccessDenial,
  type AccessLevel,
  type Funding,
  type GetAccessResponse,
  type KeySummary,
} from '@adventure/shared'
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import { lookupKey } from '../byok/store'
import { db } from '../firebase'
import { requireAuth } from '../callables/util'

/**
 * WHO MAY PLAY, AND ON WHOSE KEY (M19). The only thing that stops a stranger with a Google account
 * from spending the owner's money (Gemini) or their Firebase budget.
 *
 * One document per person decides it: `allowlist/{lower-cased email}` (shared/src/firestore.ts
 * COLLECTIONS.allowlist). Its `funding` says on whose key they play: absent or `'owner'` →
 * owner-funded (every entry made before M19, and `npm run allowlist -- add`); `'own'` → approved
 * by the admin to play on their own Gemini key only (they must add one, M18). An optional `uid`
 * ties an entry to the one account the admin approved; `admin: true` opens the admin page. The
 * Firestore rules (`player()` in firestore.rules) apply the same rules to the same document.
 *
 *   level 'owner'    → admitted (`via: 'allowlist'`); model calls on the owner's key.
 *   level 'approved' → admitted only with a valid stored key (`via: 'key'`); otherwise refused
 *                      with `key_needed` / `key_invalid` (they may still add or remove a key).
 *   level 'none'     → refused (`not_invited`); may only call getAccess and requestAccess.
 *
 * `requirePlayer` is the single server-side guard. Callables never call it directly: they are
 * declared with `playerCallable` (callables/player.ts), which runs it before the handler, so
 * the check happens before input parsing, rate-limit buckets or quota writes. An unapproved
 * caller costs one Firestore read per call and never gets a per-user document.
 *
 * Which key PAYS is decided separately, from a fresh read, by gemini/resolve.ts (`fundingNow`):
 * the cache below only affects admission, never billing.
 */

/**
 * Positive answers are cached in memory per function instance for this long, so a removal (or
 * a revoke on the admin page) takes effect within about a minute on other warm instances. A
 * cached entry that would refuse the caller is never trusted: it is read again first, so someone
 * just added, approved or switched gets in at once. Firestore rules (client reads) read the entry
 * on every request, without any delay. The admin check is never cached.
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

/** How a caller was let in: owner-funded (owner's key), approved with their own key, or the emulator bypass. */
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

// ---------------------------------------------------------------- the entry

/** An `allowlist/{email}` document, as the guard reads it. */
export interface AccessEntry {
  funding: Funding
  /** The one account admitted under this address, or null (matched by address alone). */
  uid: string | null
  admin: boolean
}

/**
 * Read an entry's data. `true` is shorthand for an empty (owner-funded) entry (test stand-ins);
 * a missing document is null. Fails closed: an unknown `funding` value or a non-string `uid`
 * admits nobody (null), exactly like the rules, which compare the same fields.
 */
export function parseEntry(data: unknown): AccessEntry | null {
  if (data === true) return { funding: 'owner', uid: null, admin: false }
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const funding: Funding | null = !('funding' in d) || d.funding === 'owner' ? 'owner' : d.funding === 'own' ? 'own' : null
  if (!funding) return null
  if (d.uid !== undefined && d.uid !== null && (typeof d.uid !== 'string' || !d.uid)) return null
  return { funding, uid: typeof d.uid === 'string' ? d.uid : null, admin: d.admin === true }
}

/** Does this entry let in this account? (An entry tied to another account does not.) */
export function entryAdmits(entry: AccessEntry | null, uid: string): entry is AccessEntry {
  return !!entry && (entry.uid === null || entry.uid === uid)
}

/** Raw entry data for an address: the document's data (`{}` if empty), `true`, or null/false/undefined for none. */
type Lookup = (id: string) => Promise<unknown>

const firestoreLookup: Lookup = async (id) => {
  const snap = await db().collection(COLLECTIONS.allowlist).doc(id).get()
  return snap.exists ? (snap.data() ?? {}) : null
}

let lookup: Lookup = firestoreLookup
/** id → the entry and when that cached copy expires. Entries that exist only. */
const cache = new Map<string, { entry: AccessEntry; expires: number }>()

/**
 * Replace the Firestore lookup (tests only; `null` restores it). Clears the cache. Unit tests use
 * it to stay off Firestore; the older integration suites use it to admit their test players
 * (`async () => true`: everyone is owner-funded).
 */
export function setAllowlistLookup(fn: Lookup | null): void {
  lookup = fn ?? firestoreLookup
  cache.clear()
}

export function clearAllowlistCache(): void {
  cache.clear()
}

/** Drop one address from this instance's cache (after the admin page changed or removed it). */
export function forgetAccess(email: string): void {
  cache.delete(allowlistId(email))
}

/** The entry for an (already normalised) address, read now, never from the cache. */
export async function freshEntry(id: string): Promise<AccessEntry | null> {
  return parseEntry(await lookup(id))
}

/**
 * The entry for an address, from this instance's cache when it has a copy younger than
 * ALLOWLIST_CACHE_TTL_MS (never inside the emulator, so tests see removals at once). `cached`
 * says where it came from; callers re-read before refusing on a cached copy.
 */
async function entryFor(id: string, nowMs: number, env: Env, fresh: boolean): Promise<{ entry: AccessEntry | null; cached: boolean }> {
  const useCache = env.FUNCTIONS_EMULATOR !== 'true' && !fresh
  const hit = cache.get(id)
  if (useCache && hit && hit.expires > nowMs) return { entry: hit.entry, cached: true }
  cache.delete(id)
  const entry = await freshEntry(id)
  if (entry && env.FUNCTIONS_EMULATOR !== 'true') {
    if (cache.size >= ALLOWLIST_CACHE_MAX) cache.clear()
    cache.set(id, { entry, expires: nowMs + ALLOWLIST_CACHE_TTL_MS })
  }
  return { entry, cached: false }
}

/** Is this address owner-funded or approved for this account right now (cached like the guard)? */
export async function isListed(id: string, nowMs = Date.now(), env: Env = process.env, uid: string | null = null): Promise<boolean> {
  const { entry } = await entryFor(id, nowMs, env, false)
  return uid === null ? !!entry : entryAdmits(entry, uid)
}

// ---------------------------------------------------------------- refusals

const DENIAL_MESSAGES: Record<AccessDenial, (email: string | null) => string> = {
  not_invited: (email) => `This game is invite-only, and ${email ?? 'this account'} has not been let in. You can ask the owner for access.`,
  key_invalid: () => 'Google no longer accepts the Gemini API key you added (it may have been deleted or restricted). Add a new key to keep playing; your adventures are safe.',
  key_needed: () => 'You’re approved to play with your own Gemini API key. Add your key to start playing.',
  no_email: () => 'This game is invite-only, and this sign-in has no email address to check against the guest list.',
  email_unverified: (email) => `This game is invite-only, and Google has not verified ${email ?? 'this address'}, so it cannot be checked against the guest list.`,
  wrong_provider: () => 'This game is invite-only and needs a Google sign-in to check the guest list.',
}

/** `permission-denied` with `details.reason = 'not_invited'` (plus the precise `denial`). */
export function notInvitedError(denial: AccessDenial, email: string | null): HttpsError {
  return new HttpsError('permission-denied', DENIAL_MESSAGES[denial](email), { reason: ERROR_REASONS.notInvited, denial })
}

// ---------------------------------------------------------------- the guard

export interface GuardDeps {
  nowMs?: number
  env?: Env
  /**
   * Also report the caller's stored key when they are owner-funded (getAccess shows it in
   * settings); the guard itself skips that read for owner-funded players.
   */
  withKey?: boolean
  /** Read the entry now, not from the cache (getAccess: it is the "Check again" answer). */
  fresh?: boolean
}

export type Access = GetAccessResponse & {
  mode: AllowlistMode
  via: AccessVia | null
  key: KeySummary | null
  level: AccessLevel
  admin: boolean
}

/** What one entry means for one caller (reads the caller's key record only when it matters). */
async function decide(entry: AccessEntry | null, uid: string, email: string, withKey: boolean, mode: AllowlistMode): Promise<Access> {
  if (!entryAdmits(entry, uid)) return { allowed: false, email, reason: 'not_invited', via: null, key: null, level: 'none', admin: false, mode }
  const admin = entry.admin
  if (entry.funding === 'owner') {
    const key = withKey ? await lookupKey(uid) : null
    return { allowed: true, email, reason: null, via: 'allowlist', key, level: 'owner', admin, mode }
  }
  const key = await lookupKey(uid)
  if (key?.status === 'valid') return { allowed: true, email, reason: null, via: 'key', key, level: 'approved', admin, mode }
  return { allowed: false, email, reason: key ? 'key_invalid' : 'key_needed', via: null, key, level: 'approved', admin, mode }
}

/** The caller's access, without throwing (used by `getAccess` and the guard). */
export async function accessOf(request: CallableRequest, deps: GuardDeps = {}): Promise<Access> {
  const env = deps.env ?? process.env
  const mode = allowlistMode(env)
  const identity = identityOf(request.auth?.token)
  const uid = request.auth?.uid ?? null
  if (mode === 'bypass') {
    const key = uid && deps.withKey ? await lookupKey(uid) : null
    // The admin page still needs the real flag, even in local play (getAccess only).
    let admin = false
    if (uid && identity.ok && deps.withKey) {
      const entry = await freshEntry(identity.email)
      admin = entryAdmits(entry, uid) && entry.admin
    }
    return { allowed: true, email: identity.email, reason: null, via: 'bypass', key, level: 'owner', admin, mode }
  }
  // Every level needs a verified Google sign-in: the same identity rules as the list.
  if (!identity.ok || !uid) {
    return { allowed: false, email: identity.email, reason: identity.ok ? 'not_invited' : identity.reason, via: null, key: null, level: 'none', admin: false, mode }
  }
  const nowMs = deps.nowMs ?? Date.now()
  const { entry, cached } = await entryFor(identity.email, nowMs, env, deps.fresh === true)
  const access = await decide(entry, uid, identity.email, deps.withKey === true, mode)
  if (access.allowed || !cached) return access
  // Never refuse on a cached copy: the admin may have just switched them to the owner's key.
  const again = await entryFor(identity.email, nowMs, env, true)
  return decide(again.entry, uid, identity.email, deps.withKey === true, mode)
}

/**
 * THE guard: returns the caller as a Player (uid, address, how they got in), or throws
 * `unauthenticated` (not signed in) or `permission-denied` / `not_invited` (not owner-funded, not
 * approved with a working key of their own, or the token cannot be matched to an address
 * safely). Runs before anything else in every callable except `getAccess`, `requestAccess`, the
 * key callables (`requireMember`) and the admin callables (`requireAdmin`).
 */
export async function requirePlayer(request: CallableRequest, deps: GuardDeps = {}): Promise<Player> {
  const uid = requireAuth(request)
  const access = await accessOf(request, deps)
  if (!access.allowed || !access.via) throw notInvitedError(access.reason ?? 'not_invited', access.email)
  return { uid, email: access.email, via: access.via }
}

/** Someone let in at some level (owner-funded or approved), whether or not they have a key. */
export interface Member {
  uid: string
  email: string | null
  level: Exclude<AccessLevel, 'none'>
}

/**
 * The key callables' guard (M19): owner-funded or approved, with or without a working key (an
 * approved person adds their first key here). Unapproved callers are refused before anything is
 * read or written for them.
 */
export async function requireMember(request: CallableRequest, deps: GuardDeps = {}): Promise<Member> {
  const uid = requireAuth(request)
  const access = await accessOf(request, deps)
  if (access.level === 'none') throw notInvitedError(access.reason ?? 'not_invited', access.email)
  return { uid, email: access.email, level: access.level }
}

/** An admin callable's caller. */
export interface Admin {
  uid: string
  email: string
}

/** `permission-denied` with `details.reason = 'not_admin'`. */
export function notAdminError(): HttpsError {
  return new HttpsError('permission-denied', 'Only the game’s admin can do that.', { reason: ERROR_REASONS.notAdmin })
}

/**
 * The admin callables' guard (M19): a verified Google sign-in whose entry has `admin: true` (set
 * only by `npm run allowlist -- admin`) and admits this account. Read from Firestore on every
 * call (never cached, also not inside the emulator's bypass), so un-admin takes effect at once.
 */
export async function requireAdmin(request: CallableRequest): Promise<Admin> {
  const uid = requireAuth(request)
  const identity = identityOf(request.auth?.token)
  if (!identity.ok) throw notAdminError()
  const entry = await freshEntry(identity.email)
  if (!entryAdmits(entry, uid) || !entry.admin) throw notAdminError()
  return { uid, email: identity.email }
}
