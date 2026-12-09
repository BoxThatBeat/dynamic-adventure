import { ERROR_REASONS, type KeyProblem } from '@adventure/shared'
import { HttpsError } from 'firebase-functions/v2/https'
import { notInvitedError } from '../access/allowlist'
import { StorytellerError } from '../game/pipeline'
import { keyProblemOf } from '../gemini/resolve'

/** Machine-readable reasons in HttpsError.details.reason (shared with the client). */
export { ERROR_REASONS }

export function fail(code: ConstructorParameters<typeof HttpsError>[0], message: string, reason?: string, extra?: Record<string, number | string>): HttpsError {
  return new HttpsError(code, message, reason ? { reason, ...extra } : undefined)
}

/**
 * M18: what to tell a key player whose own Gemini key made a call fail. Specific and friendly,
 * pointing at the key screen; never the raw error (which could echo request details). An invalid
 * (or vanished) key comes back as the guard's own `not_invited` refusal, which switches the client
 * to the key screen straight away.
 */
const KEY_MESSAGES: Record<Exclude<KeyProblem, 'invalid'>, { code: ConstructorParameters<typeof HttpsError>[0]; message: string }> = {
  billing: {
    code: 'failed-precondition',
    message: 'Your Gemini API key’s Google Cloud project needs billing turned on for this. Nothing was lost. See “How to create a key” on the key screen, or replace the key in Settings.',
  },
  free_tier: {
    code: 'failed-precondition',
    message: 'Your Gemini API key is on Google’s free tier, which can’t do this (pictures and music need billing turned on for the key’s project). The story itself goes on.',
  },
  quota: {
    code: 'resource-exhausted',
    message: 'Your Gemini API key has reached a Google usage limit for now (its project’s rate or daily quota). Nothing was lost. Wait a while and try again, or turn on billing to raise the limit.',
  },
  denied: {
    code: 'failed-precondition',
    message: 'Google refused this request for your Gemini API key’s project (it may not be allowed to use this model). Nothing was lost. Check the key in Google AI Studio, or replace it in Settings.',
  },
}

export function keyProblemError(problem: KeyProblem, missing = false): HttpsError {
  // M19: a vanished key means an approved player without one (key_needed), never "not approved".
  if (problem === 'invalid') return notInvitedError(missing ? 'key_needed' : 'key_invalid', null)
  const { code, message } = KEY_MESSAGES[problem]
  return fail(code, message, ERROR_REASONS.geminiKey, { problem })
}

/** Map anything thrown in a handler to an HttpsError the client can show. */
export function toHttpsError(err: unknown): HttpsError {
  if (err instanceof HttpsError) return err
  const keyProblem = keyProblemOf(err)
  if (keyProblem) {
    console.warn('call failed on the player’s own Gemini key', { problem: keyProblem.problem })
    return keyProblemError(keyProblem.problem, keyProblem.missing)
  }
  if (err instanceof StorytellerError) {
    console.warn(err.message, err.cause)
    return fail('unavailable', 'The storyteller is unavailable right now. Nothing was lost — try again in a moment.', ERROR_REASONS.storyteller)
  }
  console.error('unexpected error', err)
  return new HttpsError('internal', 'Something went wrong on the server. Nothing was saved — try again.')
}
