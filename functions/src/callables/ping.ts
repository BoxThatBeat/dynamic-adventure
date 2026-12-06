import { PingRequestSchema, type PingResponse } from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { parseInput, requireAuth } from './util'

/** Auth-required health check proving client → functions wiring. */
export const ping = onCall<unknown, Promise<PingResponse>>(async (request) => {
  const uid = requireAuth(request)
  const { message } = parseInput(PingRequestSchema, request.data)
  return {
    ok: true,
    uid,
    echo: message ? `pong: ${message}` : 'pong',
    serverTime: new Date().toISOString(),
  }
})
