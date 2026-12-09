import { GetAccessRequestSchema, type GetAccessResponse } from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { accessOf } from '../access/allowlist'
import { refs } from '../game/store'
import { parseInput, requireAuth } from './util'

/**
 * Is the signed-in caller on the guest list (or, M18, let in with their own Gemini key)? Also says
 * how (`via`) and summarises their stored key (last 4 characters, dates, status; never the key). The client asks once after sign-in (and on "Check
 * again") and shows either the game or the "not on the guest list" screen. Never throws for a
 * stranger, has no rate-limit bucket and writes nothing in production: a stranger costs one
 * Firestore read per call (the same read the guard makes).
 *
 * Emulator bypass only (allowlist not enforced, see access/allowlist.ts `allowlistMode`): the
 * caller's address is added to `allowlist/` so the Firestore rules, which require an entry for
 * every client read and cannot see emulator settings, let local players read their games with
 * zero setup. Never happens in a deployed function or with EMULATOR_ENFORCE_ALLOWLIST=true.
 */
export const getAccess = onCall<unknown, Promise<GetAccessResponse>>(async (request) => {
  requireAuth(request)
  parseInput(GetAccessRequestSchema, request.data ?? {})
  const { mode, ...access } = await accessOf(request, { withKey: true })
  if (mode === 'bypass' && access.email) {
    const ref = refs.allowlistEntry(access.email)
    if (!(await ref.get()).exists) await ref.set({ note: 'Added automatically by the Functions emulator (allowlist not enforced).', addedAtMs: Date.now() })
  }
  return access
})
