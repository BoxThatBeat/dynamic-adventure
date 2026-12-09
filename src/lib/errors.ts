/** Turn errors from callables (FirebaseError with code `functions/<code>`) into UI text. */

export interface CallError {
  message: string
  /** HttpsError details.reason from the server (ERROR_REASONS in shared/src/api.ts). */
  reason: string | null
  code: string | null
  /** Worth offering a retry button. */
  retryable: boolean
  /** rate_limited: wait this long before trying again. */
  retryAfterMs: number | null
  /** daily_quota: when the daily allowance comes back. */
  resetsAtMs: number | null
  /** M18 gemini_key: what was wrong with the player's own key (KEY_PROBLEMS). */
  problem: string | null
}

const FALLBACKS: Record<string, string> = {
  unauthenticated: 'You were signed out. Sign in again to continue.',
  'deadline-exceeded': 'The storyteller took too long to answer. Try again.',
  unavailable: 'Could not reach the server. Check your connection and try again.',
  internal: 'Something went wrong on the server. Try again.',
  'permission-denied': 'That belongs to someone else.',
  'not-found': 'That could not be found. It may have been deleted.',
}

const OFFLINE = "You're offline, so that wasn't sent. Nothing was lost — try again when you're back online."

const NOT_RETRYABLE = new Set(['permission-denied', 'not-found', 'invalid-argument', 'unauthenticated', 'resource-exhausted'])

/** "7:00 PM" in the player's own time zone. */
export function localTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export function toCallError(err: unknown): CallError {
  const e = err as { code?: unknown; message?: unknown; details?: unknown }
  const code = typeof e?.code === 'string' ? e.code.replace(/^functions\//, '') : null
  const details = (e?.details ?? {}) as { reason?: unknown; retryAfterMs?: unknown; resetsAtMs?: unknown; problem?: unknown }
  const reason = typeof details.reason === 'string' ? details.reason : null
  const retryAfterMs = typeof details.retryAfterMs === 'number' ? details.retryAfterMs : null
  const resetsAtMs = typeof details.resetsAtMs === 'number' ? details.resetsAtMs : null
  const problem = typeof details.problem === 'string' ? details.problem : null
  // Firebase JS SDK 13 appends the HTTP status to every callable error ("… [429]"): drop it.
  let message = typeof e?.message === 'string' && e.message ? e.message.replace(/\s*\[\d{3}\]$/, '') : ''
  if (!message) message = 'Something went wrong.'
  // The SDK uses the bare code as the message when the server gave none (e.g. "internal").
  const bare = !!code && (message === code || message.toLowerCase() === code.replace(/-/g, ' '))
  if (bare && FALLBACKS[code!]) message = FALLBACKS[code!]!
  if ((bare || code === 'unavailable' || code === 'internal' || code === 'deadline-exceeded') && isOffline()) message = OFFLINE
  if (reason === 'daily_quota' && resetsAtMs) message = `${message} (That is ${localTime(resetsAtMs)} your time.)`
  // A short-window rate limit is worth retrying (after the wait); other limits are not.
  // M18: a problem with the player's own key is fixed at Google (or by a new key), not by retrying;
  // only a spent quota comes back by itself.
  const keyStuck = reason === 'gemini_key' && problem !== 'quota'
  const retryable =
    reason === 'rate_limited' ||
    (!(code && NOT_RETRYABLE.has(code)) && !keyStuck && reason !== 'saves_full' && reason !== 'stale_turn' && reason !== 'adventure_ended' && reason !== 'daily_quota')
  return { message, reason, code, retryable, retryAfterMs, resetsAtMs, problem }
}

/** Plain message of anything thrown (for places that only show text). */
export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) return toCallError(err).message
  if (isOffline()) return OFFLINE
  return err instanceof Error ? err.message : String(err)
}
