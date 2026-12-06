import {
  CALLABLES,
  PingResponseSchema,
  type PingRequest,
  type PingResponse,
} from '@adventure/shared'
import { httpsCallable } from 'firebase/functions'
import { functions } from './firebase'

/**
 * Typed wrappers around Cloud Functions callables. Responses are validated with the
 * shared zod schemas so a client/server contract drift fails loudly.
 */
export async function ping(request: PingRequest = {}): Promise<PingResponse> {
  const call = httpsCallable<PingRequest, unknown>(functions, CALLABLES.ping)
  const result = await call(request)
  return PingResponseSchema.parse(result.data)
}
