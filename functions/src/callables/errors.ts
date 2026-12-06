import { ERROR_REASONS } from '@adventure/shared'
import { HttpsError } from 'firebase-functions/v2/https'
import { StorytellerError } from '../game/pipeline'

/** Machine-readable reasons in HttpsError.details.reason (shared with the client). */
export { ERROR_REASONS }

export function fail(code: ConstructorParameters<typeof HttpsError>[0], message: string, reason?: string, extra?: Record<string, number | string>): HttpsError {
  return new HttpsError(code, message, reason ? { reason, ...extra } : undefined)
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
