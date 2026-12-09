import {
  ERROR_REASONS,
  RemoveGeminiKeyRequestSchema,
  SetGeminiKeyRequestSchema,
  checkGeminiKeyFormat,
  type RemoveGeminiKeyResponse,
  type SetGeminiKeyResponse,
} from '@adventure/shared'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { allowlistMode, entryAdmits, notInvitedError, parseEntry, requireMember } from '../access/allowlist'
import { BYOK_SECRET_NAME } from '../byok/crypto'
import { attemptsRef, deleteKey, saveKey } from '../byok/store'
import { DAILY_KEY_FAILURES, KEY_CALLABLE_TIMEOUT_SECONDS, RATE_LIMITS } from '../config/limits'
import { db } from '../firebase'
import { utcDay } from '../game/quota'
import { effectiveRule, takeToken, waitPhrase } from '../game/rateLimit'
import { nextUtcMidnight, refs } from '../game/store'
import { checkPlayerKey } from '../gemini/resolve'
import { parseInput } from './util'

/**
 * M18 — the two callables that let an approved person in with their own Gemini API key. They are
 * NOT behind `requirePlayer` (an approved person without a key calls them to get in) but, since
 * M19, behind `requireMember`: only someone owner-funded or approved by the admin may store or
 * remove a key. Anyone else is refused before anything is read or written for them. They do
 * nothing that costs the owner money:
 *
 *  - setGeminiKey: owner-funded or approved (a verified Google sign-in); rate-limited (RATE_LIMITS.keySubmit) and at most
 *    DAILY_KEY_FAILURES refused keys a day, both in `byokAttempts/{uid}`; then a format check, then
 *    one free list-models call ON THAT KEY (gemini/resolve.ts checkPlayerKey; this function is not
 *    even given GEMINI_API_KEY, only BYOK_ENCRYPTION_KEY), then the key is stored encrypted. The key
 *    is never logged, never returned (only its last 4 characters) and never put in an error.
 *  - removeGeminiKey: deletes the caller's record. The guard reads it fresh on every call (no
 *    cache), so the next call on any instance refuses them unless they are on the guest list. Their
 *    adventures stay stored; they see the key screen again.
 */

const REJECTED = {
  invalid:
    'Google didn’t accept this key. Check that you copied all of it from the API keys page in Google AI Studio. A key restricted to other APIs, a blocked key, or a key whose project still needs verifying is refused too.',
  network: 'Couldn’t reach Google to check the key just now. Nothing was saved and this didn’t count as a try. Try again in a moment.',
} as const

function attemptsMessage(resetsAtMs: number): string {
  return `Too many keys were refused today. You can try again after ${new Date(resetsAtMs).toISOString().slice(11, 16)} UTC.`
}

/** Today's refused keys, from a `byokAttempts` doc. */
function failuresToday(data: FirebaseFirestore.DocumentData | undefined, day: string): number {
  return data?.day === day && typeof data.failures === 'number' ? data.failures : 0
}

export const setGeminiKey = onCall<unknown, Promise<SetGeminiKeyResponse>>(
  { secrets: [BYOK_SECRET_NAME], timeoutSeconds: KEY_CALLABLE_TIMEOUT_SECONDS },
  async (request) => {
    // M19: approved or owner-funded only (a verified Google address, as for the guest list).
    const member = await requireMember(request)
    const uid = member.uid
    const input = parseInput(SetGeminiKeyRequestSchema, request.data)
    const nowMs = Date.now()
    const day = utcDay(nowMs)
    const resetsAtMs = nextUtcMidnight(nowMs)
    const ref = attemptsRef(uid)

    // Rate bucket + daily cap of refused keys, before anything else is looked at.
    const gate = await db().runTransaction(async (tx) => {
      const data = (await tx.get(ref)).data()
      if (failuresToday(data, day) >= DAILY_KEY_FAILURES) return 'capped' as const
      if (process.env.RATE_LIMITS !== 'off') {
        const res = takeToken(data?.rate, nowMs, effectiveRule(RATE_LIMITS.keySubmit))
        if (!res.ok) {
          throw new HttpsError('resource-exhausted', `You're going a little fast. Try again in ${waitPhrase(res.retryAfterMs)}.`, {
            reason: ERROR_REASONS.rateLimited,
            retryAfterMs: res.retryAfterMs,
          })
        }
        tx.set(ref, { rate: res.bucket }, { merge: true })
      }
      return 'open' as const
    })
    if (gate === 'capped') return { status: 'rejected', problem: 'attempts', message: attemptsMessage(resetsAtMs), resetsAtMs }

    const countFailure = () =>
      db().runTransaction(async (tx) => {
        const data = (await tx.get(ref)).data()
        tx.set(ref, { day, failures: failuresToday(data, day) + 1 }, { merge: true })
      })

    const format = checkGeminiKeyFormat(input.key)
    if (!format.ok) {
      await countFailure()
      return { status: 'rejected', problem: 'format', message: format.message, resetsAtMs: null }
    }

    const check = await checkPlayerKey(format.key)
    if (check === 'network') return { status: 'rejected', problem: 'network', message: REJECTED.network, resetsAtMs: null }
    if (check === 'invalid') {
      await countFailure()
      return { status: 'rejected', problem: 'invalid', message: REJECTED.invalid, resetsAtMs: null }
    }
    // Store it only if the caller still has access now (a revoke during the check wins).
    const email = member.email
    const guard =
      allowlistMode() === 'bypass' || !email
        ? undefined
        : async (tx: FirebaseFirestore.Transaction) => {
            const snap = await tx.get(refs.allowlistEntry(email))
            if (!entryAdmits(parseEntry(snap.exists ? (snap.data() ?? {}) : null), uid)) throw notInvitedError('not_invited', email)
          }
    const key = await saveKey(uid, format.key, Date.now(), email, guard)
    console.info('Gemini key stored', { uid, last4: key.last4 })
    return { status: 'saved', key }
  },
)

export const removeGeminiKey = onCall<unknown, Promise<RemoveGeminiKeyResponse>>(async (request) => {
  const { uid } = await requireMember(request)
  parseInput(RemoveGeminiKeyRequestSchema, request.data ?? {})
  const removed = await deleteKey(uid)
  if (removed) console.info('Gemini key removed', { uid })
  return { ok: true, removed }
})
