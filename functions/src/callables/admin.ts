import {
  AdminDecideRequestSchema,
  AdminListAccessRequestSchema,
  AdminRevokeAccessRequestSchema,
  AdminSetFundingRequestSchema,
  COLLECTIONS,
  allowlistId,
  type AdminDecideResponse,
  type AdminListAccessResponse,
  type AdminOkResponse,
  type AdminPersonRow,
  type AdminRequestRow,
  type AdminRevokeAccessResponse,
  type Funding,
} from '@adventure/shared'
import { getAuth } from 'firebase-admin/auth'
import { HttpsError } from 'firebase-functions/v2/https'
import { forgetAccess, parseEntry, type Admin } from '../access/allowlist'
import { parseRequest, readCounters } from '../access/requests'
import { keysOf } from '../byok/store'
import { ADMIN_LIST_MAX_PEOPLE, ADMIN_LIST_MAX_REQUESTS } from '../config/limits'
import { adminApp, db } from '../firebase'
import { usedToday } from '../game/quota'
import { refs } from '../game/store'
import { adminCallable } from './player'
import { parseInput } from './util'

/**
 * M19 — the admin page's callables. Every one is declared with `adminCallable`, which re-reads the
 * caller's `allowlist/{email}` entry on every call and requires `admin: true` (set only by
 * `npm run allowlist -- admin`; nothing here or anywhere else in the code writes that field).
 * None of them makes a model call. The admin cannot change or revoke their own entry, nor another
 * admin's, from here (no lock-out; the script is the way to change admins).
 */

const SCRIPT_ONLY = 'Admins are managed with `npm run allowlist`, not from this page.'
const NOT_YOURSELF = 'You can’t change your own access from this page (use `npm run allowlist`).'

// ---------------------------------------------------------------- account lookup (names, usage)

/** email → the account behind it (for usage counters and a display name), when known. */
export type AccountLookup = (emails: string[]) => Promise<Map<string, { uid: string; name: string | null }>>

const authAccounts: AccountLookup = async (emails) => {
  const out = new Map<string, { uid: string; name: string | null }>()
  // A demo project exists only in the emulators: never ask a real Auth service from tests.
  if ((process.env.GCLOUD_PROJECT ?? '').startsWith('demo-') && !process.env.FIREBASE_AUTH_EMULATOR_HOST) return out
  try {
    for (let i = 0; i < emails.length; i += 100) {
      const res = await getAuth(adminApp()).getUsers(emails.slice(i, i + 100).map((email) => ({ email })))
      for (const user of res.users) if (user.email) out.set(allowlistId(user.email), { uid: user.uid, name: user.displayName ?? null })
    }
  } catch (err) {
    console.warn('admin page: could not look up accounts', { error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
  }
  return out
}

let accountLookup: AccountLookup = authAccounts

/** Test hook: replace the Firebase Auth lookup (null restores it). */
export function setAccountLookup(fn: AccountLookup | null): void {
  accountLookup = fn ?? authAccounts
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// ---------------------------------------------------------------- list

export const adminListAccess = adminCallable<AdminListAccessResponse>(async (request, admin) => {
  parseInput(AdminListAccessRequestSchema, request.data ?? {})
  const nowMs = Date.now()
  const [entriesSnap, pendingSnap, metaSnap, keysSnap] = await Promise.all([
    refs.allowlist().limit(ADMIN_LIST_MAX_PEOPLE + 1).get(),
    refs.accessRequests().where('status', '==', 'pending').limit(ADMIN_LIST_MAX_REQUESTS + 1).get(),
    refs.accessMeta().get(),
    // Only the address and status of each key record: never the ciphertext.
    db().collection(COLLECTIONS.byokKeys).select('email', 'status').limit(5000).get(),
  ])

  const requests: AdminRequestRow[] = pendingSnap.docs
    .map((d) => parseRequest(d.data()))
    .filter((r): r is NonNullable<typeof r> => !!r && r.status === 'pending')
    .sort((a, b) => a.createdAtMs - b.createdAtMs)
    .slice(0, ADMIN_LIST_MAX_REQUESTS)
    .map((r) => ({ uid: r.uid, email: r.email, name: r.name, note: r.note, createdAtMs: r.createdAtMs }))
  // The waiting-requests counter heals itself when it drifted (e.g. a request deleted by hand).
  if (pendingSnap.size <= ADMIN_LIST_MAX_REQUESTS && readCounters(metaSnap.data(), nowMs).pending !== pendingSnap.size) {
    await refs.accessMeta().set({ pending: pendingSnap.size }, { merge: true })
  }

  const keyByUid = new Map<string, boolean>()
  const keyByEmail = new Map<string, { uid: string; valid: boolean }>()
  for (const d of keysSnap.docs) {
    const valid = d.get('status') === 'valid'
    keyByUid.set(d.id, valid)
    const email = str(d.get('email'))
    if (email) keyByEmail.set(email, { uid: d.id, valid })
  }

  const entries = entriesSnap.docs.slice(0, ADMIN_LIST_MAX_PEOPLE).flatMap((d) => {
    const entry = parseEntry(d.data() ?? {})
    return entry ? [{ email: d.id, entry, data: d.data() }] : []
  })
  const unknown = entries.filter((e) => !e.entry.uid && !keyByEmail.has(e.email)).map((e) => e.email)
  const accounts = unknown.length ? await accountLookup(unknown) : new Map<string, { uid: string; name: string | null }>()
  const uidOf = (e: (typeof entries)[number]) => e.entry.uid ?? keyByEmail.get(e.email)?.uid ?? accounts.get(e.email)?.uid ?? null
  const uids = [...new Set(entries.map(uidOf).filter((u): u is string => !!u))]
  const users = uids.length ? await db().getAll(...uids.map((uid) => refs.user(uid))) : []
  const usage = new Map(users.map((u) => [u.id, u.exists ? usedToday(u.get('quota'), nowMs) : { turns: 0, images: 0, voice: 0, music: 0 }]))

  const people: AdminPersonRow[] = entries
    .map(({ email, entry, data }) => {
      const uid = uidOf({ email, entry, data })
      const hasKey = (uid !== null && keyByUid.get(uid) === true) || keyByEmail.get(email)?.valid === true
      return {
        email,
        name: str(data.name) ?? accounts.get(email)?.name ?? null,
        funding: entry.funding,
        admin: entry.admin,
        self: email === admin.email,
        bound: entry.uid !== null,
        hasKey,
        approvedAtMs: num(data.approvedAtMs),
        addedAtMs: num(data.addedAtMs),
        note: str(data.note),
        usage: uid ? (usage.get(uid) ?? null) : null,
      }
    })
    .sort((a, b) => (a.funding === b.funding ? a.email.localeCompare(b.email) : a.funding === 'owner' ? -1 : 1))

  return {
    requests,
    people,
    pendingCount: Math.min(pendingSnap.size, ADMIN_LIST_MAX_REQUESTS),
    truncated: { requests: pendingSnap.size > ADMIN_LIST_MAX_REQUESTS, people: entriesSnap.size > ADMIN_LIST_MAX_PEOPLE },
    limits: { requests: ADMIN_LIST_MAX_REQUESTS, people: ADMIN_LIST_MAX_PEOPLE },
  }
})

// ---------------------------------------------------------------- decide a request

/**
 * Approve (own key, the default on the page; or the owner's key) or decline a pending request, in
 * one transaction. An approval writes `allowlist/{request email}` with the request's `uid`, so only
 * that account is admitted under the address. If the address already has an entry for the same
 * person (no uid, or this uid), it is left exactly as it is (`already_member`); an entry tied to
 * a different account is refused (revoke that one first).
 */
export const adminDecideRequest = adminCallable<AdminDecideResponse>(async (request, admin) => {
  const input = parseInput(AdminDecideRequestSchema, request.data)
  const ref = refs.accessRequest(input.uid)
  const metaRef = refs.accessMeta()
  const outcome = await db().runTransaction(async (tx) => {
    const reqSnap = await tx.get(ref)
    const req = parseRequest(reqSnap.data())
    if (!req) throw new HttpsError('not-found', 'That request is no longer there. Reload the page.')
    if (req.status !== 'pending') throw new HttpsError('failed-precondition', 'That request was already answered. Reload the page.')
    const metaSnap = await tx.get(metaRef)
    const entryRef = refs.allowlistEntry(req.email)
    const entrySnap = await tx.get(entryRef)
    const nowMs = Date.now()
    const counters = readCounters(metaSnap.data(), nowMs)
    const decided = { decidedAtMs: nowMs, decidedBy: admin.email, updatedAtMs: nowMs }
    if (input.decision === 'decline') {
      tx.update(ref, { status: 'declined', ...decided })
      tx.set(metaRef, { pending: Math.max(0, counters.pending - 1) }, { merge: true })
      return 'declined' as const
    }
    const funding: Funding = input.decision === 'approve_owner' ? 'owner' : 'own'
    let result: 'approved' | 'already_member' = 'approved'
    if (entrySnap.exists) {
      const existing = parseEntry(entrySnap.data() ?? {})
      if (existing?.uid && existing.uid !== req.uid) {
        throw new HttpsError('failed-precondition', `${req.email} already has access through another Google account. Revoke that access first, then approve.`)
      }
      result = 'already_member'
    } else {
      tx.set(entryRef, { funding, uid: req.uid, name: req.name, approvedAtMs: nowMs, approvedBy: admin.email, addedAtMs: nowMs })
    }
    tx.update(ref, { status: 'approved', funding, ...decided })
    tx.set(metaRef, { pending: Math.max(0, counters.pending - 1) }, { merge: true })
    return result
  })
  console.info('access request answered', { uid: input.uid, decision: input.decision, outcome })
  return { ok: true, outcome }
})

// ---------------------------------------------------------------- funding switch

/** A target entry the page may change: exists, is not the caller's, is not an admin's. */
async function changeableEntry(tx: FirebaseFirestore.Transaction, admin: Admin, rawEmail: string) {
  const email = allowlistId(rawEmail)
  if (email === admin.email) throw new HttpsError('failed-precondition', NOT_YOURSELF)
  const ref = refs.allowlistEntry(email)
  const snap = await tx.get(ref)
  if (!snap.exists) throw new HttpsError('not-found', `${email} has no access (any more). Reload the page.`)
  const entry = parseEntry(snap.data() ?? {})
  if (!entry) throw new HttpsError('failed-precondition', `The entry for ${email} has a field this page does not understand; fix it in the Firebase console.`)
  if (entry.admin) throw new HttpsError('failed-precondition', SCRIPT_ONLY)
  return { email, ref, entry }
}

/**
 * "Plays on their own key" ↔ "Plays on my key (I pay)": one field of one document, one write.
 * Who pays is read fresh before every model call (gemini/resolve.ts fundingNow), so the switch
 * changes who pays from the next call on; a call already on its way keeps its key. Their stored
 * key is left untouched either way (unused while the owner pays).
 */
export const adminSetFunding = adminCallable<AdminOkResponse>(async (request, admin) => {
  const input = parseInput(AdminSetFundingRequestSchema, request.data)
  const email = await db().runTransaction(async (tx) => {
    const target = await changeableEntry(tx, admin, input.email)
    if (target.entry.funding !== input.funding) {
      tx.update(target.ref, { funding: input.funding, fundingChangedAtMs: Date.now(), fundingChangedBy: admin.email })
    }
    return target.email
  })
  forgetAccess(email)
  console.info('funding switched', { email, funding: input.funding })
  return { ok: true }
})

// ---------------------------------------------------------------- revoke

/**
 * Take someone's access away, in one transaction: their entry is deleted, every stored key of
 * theirs is deleted (by uid and by the address it was added under), and their request (if it is
 * known) is marked revoked, which starts the same cool-off as a decline. Client reads are refused
 * at once (the rules read the entry on every request); callables on other warm instances within
 * ALLOWLIST_CACHE_TTL_MS; model calls at once (the payer is read fresh). Adventures stay stored.
 */
export const adminRevokeAccess = adminCallable<AdminRevokeAccessResponse>(async (request, admin) => {
  const input = parseInput(AdminRevokeAccessRequestSchema, request.data)
  const { email, keyDeleted } = await db().runTransaction(async (tx) => {
    const target = await changeableEntry(tx, admin, input.email)
    const keys = await keysOf(tx, { uid: target.entry.uid, email: target.email })
    const reqRefs = [...new Set([target.entry.uid, ...keys.map((k) => k.id)].filter((u): u is string => !!u))].map((uid) => refs.accessRequest(uid))
    const reqSnaps = await Promise.all(reqRefs.map((r) => tx.get(r)))
    const nowMs = Date.now()
    tx.delete(target.ref)
    for (const key of keys) tx.delete(key)
    for (const snap of reqSnaps) {
      const req = parseRequest(snap.data())
      if (req?.status === 'approved' && req.email === target.email) tx.update(snap.ref, { status: 'revoked', decidedAtMs: nowMs, decidedBy: admin.email, updatedAtMs: nowMs })
    }
    return { email: target.email, keyDeleted: keys.length > 0 }
  })
  forgetAccess(email)
  console.info('access revoked', { email, keyDeleted })
  return { ok: true, keyDeleted }
})
