import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import { z } from 'zod'

/** Returns the caller's uid or throws `unauthenticated`. */
export function requireAuth(request: CallableRequest): string {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'You must be signed in.')
  return uid
}

/** Validates callable input with a shared zod schema or throws `invalid-argument`. */
export function parseInput<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {})
  if (!result.success) throw new HttpsError('invalid-argument', z.prettifyError(result.error))
  return result.data
}
