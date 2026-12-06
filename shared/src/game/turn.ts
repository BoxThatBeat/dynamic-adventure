import { z } from 'zod'
import { DiceRollSchema } from './dice'
import { CallOutcomeSchema, ResolvedEventSchema } from './events'
import { ActSchema, OrientationSchema } from './state'

/** `adventures/{id}/turns/{n}`: one player input and everything that resulted from it. */
export const TurnRecordSchema = z.object({
  n: z.int().min(0),
  input: z.object({
    kind: z.enum(['text', 'hotspot', 'action', 'system']),
    /** What the player typed, or the text equivalent of a click/action. */
    text: z.string().max(2000),
    /** Hotspot id or action kind, if any. */
    ref: z.string().nullable(),
  }),
  orientation: OrientationSchema,
  narration: z.string().max(8000),
  events: z.array(ResolvedEventSchema),
  rolls: z.array(DiceRollSchema),
  outcomes: z.array(CallOutcomeSchema),
  act: ActSchema,
  tension: z.int().min(0).max(100),
  createdAtMs: z.number(),
})
export type TurnRecord = z.infer<typeof TurnRecordSchema>
