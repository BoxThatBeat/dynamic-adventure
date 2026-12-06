import { HttpsError } from 'firebase-functions/v2/https'
import { StorytellerError } from '../game/pipeline'

/** Machine-readable reasons in HttpsError.details.reason (the client switches on these). */
export const ERROR_REASONS = {
  savesFull: 'saves_full',
  dailyQuota: 'daily_quota', // thrown from game/store.ts consumeQuotaTx
  turnInProgress: 'turn_in_progress',
  staleTurn: 'stale_turn',
  ended: 'adventure_ended',
  storyteller: 'storyteller_unavailable',
} as const

export function fail(code: ConstructorParameters<typeof HttpsError>[0], message: string, reason?: string): HttpsError {
  return new HttpsError(code, message, reason ? { reason } : undefined)
}

/** Map anything thrown in a handler to an HttpsError the client can show. */
export function toHttpsError(err: unknown): HttpsError {
  if (err instanceof HttpsError) return err
  if (err instanceof StorytellerError) {
    console.warn(err.message, err.cause)
    return fail('unavailable', 'The storyteller is unavailable right now. Nothing was lost — try again in a moment.', ERROR_REASONS.storyteller)
  }
  console.error('unexpected error', err)
  return new HttpsError('internal', 'Something went wrong on the server. Nothing was saved — try again.')
}
