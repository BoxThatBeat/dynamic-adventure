/** Turn errors from callables (FirebaseError with code `functions/<code>`) into UI text. */

export interface CallError {
  message: string
  /** HttpsError details.reason from the server (see functions/src/callables/errors.ts). */
  reason: string | null
  code: string | null
  /** Worth offering a retry button. */
  retryable: boolean
}

const FALLBACKS: Record<string, string> = {
  unauthenticated: 'You were signed out. Sign in again to continue.',
  'deadline-exceeded': 'The storyteller took too long to answer. Try again.',
  unavailable: 'Could not reach the server. Check your connection and try again.',
  internal: 'Something went wrong on the server. Try again.',
}

const NOT_RETRYABLE = new Set(['permission-denied', 'not-found', 'invalid-argument', 'unauthenticated', 'resource-exhausted'])

export function toCallError(err: unknown): CallError {
  const e = err as { code?: unknown; message?: unknown; details?: unknown }
  const code = typeof e?.code === 'string' ? e.code.replace(/^functions\//, '') : null
  const details = e?.details as { reason?: unknown } | undefined
  const reason = typeof details?.reason === 'string' ? details.reason : null
  let message = typeof e?.message === 'string' && e.message ? e.message : 'Something went wrong.'
  // The SDK uses the bare code as the message when the server gave none (e.g. "internal").
  if (code && (message === code || message.toLowerCase() === code.replace(/-/g, ' ')) && FALLBACKS[code]) message = FALLBACKS[code]
  const retryable = !(code && NOT_RETRYABLE.has(code)) && reason !== 'saves_full' && reason !== 'stale_turn' && reason !== 'adventure_ended'
  return { message, reason, code, retryable }
}
