import { z } from 'zod'
import { DiceRollSchema } from './dice'
import { CallOutcomeSchema, ResolvedEventSchema } from './events'
import { ActSchema, OrientationSchema } from './state'

/**
 * `adventures/{id}/turns/{n}`: one log entry — a player input (story turn or direct action) and
 * everything that resulted from it. `n` is the log sequence (0 = the opening written by
 * createAdventure; direct actions get their own entries), so it is NOT the story turn number:
 * that is `storyTurn` (= `adventure.turn` after the entry; direct actions don't advance it).
 */
export const TurnRecordSchema = z.object({
  n: z.int().min(0),
  storyTurn: z.int().min(0),
  input: z.object({
    /** text: typed (possibly addressed, see `to`); hotspot: tapped a scene hotspot or a character's Examine. */
    kind: z.enum(['text', 'hotspot', 'action', 'system']),
    /** What the player typed, or the text equivalent of a click/action. */
    text: z.string().max(2000),
    /** Hotspot id, examined character id (kind 'hotspot') or action kind, if any. */
    ref: z.string().nullable(),
    /** Character the player addressed directly (Reply / Talk in the UI), if any (M4). */
    to: z.string().nullable().default(null),
    /** Hotbar item the player selected and used with this input (M5 select-to-use), if any. */
    item: z.string().nullable().default(null),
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
