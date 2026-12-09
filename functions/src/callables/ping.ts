import { PingRequestSchema, type PingResponse } from '@adventure/shared'
import { playerCallable } from './player'
import { parseInput } from './util'

/**
 * Health check proving client → functions wiring. M19: behind the guard like every other callable
 * (an unapproved account may call only getAccess and requestAccess).
 */
export const ping = playerCallable<PingResponse>(async (request, uid) => {
  const { message } = parseInput(PingRequestSchema, request.data)
  return {
    ok: true,
    uid,
    echo: message ? `pong: ${message}` : 'pong',
    serverTime: new Date().toISOString(),
  }
})
