import { z } from 'zod'

/**
 * Callable contract between client and functions. Every callable gets:
 *  - a name in CALLABLES (the exported function name in functions/src/index.ts),
 *  - a request schema (validated server-side) and a response schema (validated client-side).
 */
export const CALLABLES = {
  ping: 'ping',
} as const

export type CallableName = (typeof CALLABLES)[keyof typeof CALLABLES]

export const PingRequestSchema = z
  .object({
    message: z.string().max(200).optional(),
  })
  .strict()

export const PingResponseSchema = z.object({
  ok: z.literal(true),
  uid: z.string().min(1),
  echo: z.string(),
  serverTime: z.string(),
})

export type PingRequest = z.infer<typeof PingRequestSchema>
export type PingResponse = z.infer<typeof PingResponseSchema>
