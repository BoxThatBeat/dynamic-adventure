import { GetAccessRequestSchema, type GetAccessResponse } from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { accessOf } from '../access/allowlist'
import { parseRequest, requestSummary } from '../access/requests'
import { refs } from '../game/store'
import { parseInput, requireAuth } from './util'

/**
 * Who is the signed-in caller to the game? M19: owner-funded, approved (own key; with or without
 * one stored yet), or not let in, plus how they get in (`via`), a summary of their stored key (last
 * 4 characters, dates, status; never the key), whether they are the admin and, for the admin, how
 * many requests are waiting (the user-menu badge). For someone not let in: the state of their own
 * access request. The client asks once after sign-in (and on "Check again") and shows the game,
 * the key screen or the request screen. Never throws for someone not let in, has no rate-limit
 * bucket and writes nothing in production; it reads their entry fresh (never the guard's cache).
 * An unapproved caller costs two Firestore reads (their entry, their request).
 *
 * Emulator bypass only (allowlist not enforced, see access/allowlist.ts `allowlistMode`): the
 * caller's address is added to `allowlist/` so the Firestore rules, which require an entry for
 * every client read and cannot see emulator settings, let local players read their games with
 * zero setup. Never happens in a deployed function or with EMULATOR_ENFORCE_ALLOWLIST=true.
 */
export const getAccess = onCall<unknown, Promise<GetAccessResponse>>(async (request) => {
  const uid = requireAuth(request)
  parseInput(GetAccessRequestSchema, request.data ?? {})
  const { mode, ...access } = await accessOf(request, { withKey: true, fresh: true })
  if (mode === 'bypass' && access.email) {
    const ref = refs.allowlistEntry(access.email)
    if (!(await ref.get()).exists) await ref.set({ note: 'Added automatically by the Functions emulator (allowlist not enforced).', addedAtMs: Date.now() })
  }
  // Their own request, only when they are not let in and could have sent one (verified Google).
  const askable = access.level === 'none' && access.reason === 'not_invited'
  const ownRequest = askable ? requestSummary(parseRequest((await refs.accessRequest(uid).get()).data())) : null
  const pendingRequests = access.admin ? (await refs.accessRequests().where('status', '==', 'pending').count().get()).data().count : null
  return { ...access, request: ownRequest, pendingRequests }
})
