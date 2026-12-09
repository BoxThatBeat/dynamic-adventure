import {
  ACCESS_NOTE_MAX,
  ERROR_REASONS,
  RequestAccessRequestSchema,
  cleanAccessText,
  type AccessRequestSummary,
  type RequestAccessResponse,
} from '@adventure/shared'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { accessOf, identityOf, notInvitedError } from '../access/allowlist'
import { inCoolOff, parseRequest, readCounters, requestSummary, requesterName, type StoredRequest } from '../access/requests'
import { DAILY_ACCESS_REQUESTS, MAX_PENDING_ACCESS_REQUESTS } from '../config/limits'
import { db } from '../firebase'
import { refs } from '../game/store'
import { parseInput, requireAuth } from './util'

/**
 * M19 — ask the owner for access. With `getAccess`, the only callable an unapproved account may
 * use (it is not behind `requirePlayer`; that is the point). It costs the owner nothing but a few
 * Firestore operations and makes no model call:
 *
 *  - a verified Google sign-in only (the same identity rules as the guest list);
 *  - someone already let in gets `admitted: true` and nothing is stored;
 *  - one request per account (`accessRequests/{uid}`): asking again while it is pending changes
 *    nothing; after a decline or a revoke, only after ACCESS_REQUEST_COOLOFF_MS;
 *  - at most MAX_PENDING_ACCESS_REQUESTS waiting and DAILY_ACCESS_REQUESTS new requests a day
 *    from everyone together (`accessMeta/requests`, in the same transaction): beyond either, a
 *    plain "try again later" and nothing stored;
 *  - the note is untrusted: cleaned (cleanAccessText) and cut to ACCESS_NOTE_MAX characters; the
 *    display name comes from the ID token, cleaned the same way.
 */
export const requestAccess = onCall<unknown, Promise<RequestAccessResponse>>(async (request) => {
  const uid = requireAuth(request)
  const identity = identityOf(request.auth?.token)
  if (!identity.ok) throw notInvitedError(identity.reason, identity.email)
  const input = parseInput(RequestAccessRequestSchema, request.data ?? {})
  const access = await accessOf(request, { fresh: true })
  if (access.level !== 'none') return { admitted: true, request: null }

  const email = identity.email
  const note = cleanAccessText(input.note ?? '', ACCESS_NOTE_MAX, { multiline: true })
  const name = requesterName(request.auth?.token)
  const ref = refs.accessRequest(uid)
  const metaRef = refs.accessMeta()

  const result = await db().runTransaction(async (tx): Promise<AccessRequestSummary | 'full'> => {
    const reqSnap = await tx.get(ref)
    const metaSnap = await tx.get(metaRef)
    const nowMs = Date.now()
    const existing = parseRequest(reqSnap.data())
    if (existing?.status === 'pending') {
      // Same request; keep the address and name current (an approval is written for the address).
      if (existing.email !== email || existing.name !== name) tx.update(ref, { email, name, updatedAtMs: nowMs })
      return requestSummary(existing)!
    }
    if (inCoolOff(existing, nowMs)) return requestSummary(existing)!
    const counters = readCounters(metaSnap.data(), nowMs)
    if (counters.pending >= MAX_PENDING_ACCESS_REQUESTS || counters.createdToday >= DAILY_ACCESS_REQUESTS) return 'full'
    const stored: StoredRequest = { uid, email, name, note, status: 'pending', createdAtMs: nowMs, updatedAtMs: nowMs, decidedAtMs: null, decidedBy: null }
    tx.set(ref, stored)
    tx.set(metaRef, { day: counters.day, createdToday: counters.createdToday + 1, pending: counters.pending + 1 })
    return requestSummary(stored)!
  })
  if (result === 'full') {
    throw new HttpsError('resource-exhausted', 'Lots of people are asking to play right now. Try again later.', { reason: ERROR_REASONS.requestsFull })
  }
  return { admitted: false, request: result }
})
