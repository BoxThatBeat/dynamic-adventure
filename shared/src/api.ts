import { z } from 'zod'
import { PlayerActionSchema } from './game/engine'
import { IdSchema, OrientationSchema, PresetSchema } from './game/state'

/**
 * Callable contract between client and functions. Every callable gets:
 *  - a name in CALLABLES (the exported function name in functions/src/index.ts),
 *  - a request schema (validated server-side) and a response schema (validated client-side).
 */
export const CALLABLES = {
  ping: 'ping',
  createAdventure: 'createAdventure',
  takeTurn: 'takeTurn',
  playerAction: 'playerAction',
  renameAdventure: 'renameAdventure',
  deleteAdventure: 'deleteAdventure',
  ensureOrientation: 'ensureOrientation',
  retryAsset: 'retryAsset',
} as const

export type CallableName = (typeof CALLABLES)[keyof typeof CALLABLES]

/** Longest free-text input a player may send in one turn. */
export const MAX_INPUT_CHARS = 500
/** Longest optional premise on the new-game screen. */
export const MAX_PREMISE_CHARS = 500
export const MAX_TITLE_CHARS = 100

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

// ---------------------------------------------------------------- adventures (M2)

/** Firestore auto-ids (and test ids): letters, digits, '-' and '_'. */
export const AdventureIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'invalid adventure id')

export const OkResponseSchema = z.object({ ok: z.literal(true) })
export type OkResponse = z.infer<typeof OkResponseSchema>

export const CreateAdventureRequestSchema = z
  .object({
    preset: PresetSchema,
    premise: z.string().trim().max(MAX_PREMISE_CHARS).optional(),
    /** Client's orientation class; only that background variant is generated. */
    orientation: OrientationSchema,
  })
  .strict()
export type CreateAdventureRequest = z.infer<typeof CreateAdventureRequestSchema>

export const CreateAdventureResponseSchema = z.object({ adventureId: z.string().min(1) })
export type CreateAdventureResponse = z.infer<typeof CreateAdventureResponseSchema>

/**
 * Where a turn's text came from (M4), so the orchestrator knows what it is about:
 *  - reply:   typed text addressed to a present character (speech bubble Reply / character Talk);
 *  - hotspot: the player tapped a scene hotspot (text = hotspotActionText);
 *  - examine: the player tapped a character's Examine (text = examineCharacterText).
 * A target that is no longer present when the turn runs is ignored (the text still plays).
 */
export const TurnViaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reply'), characterId: IdSchema }).strict(),
  z.object({ kind: z.literal('hotspot'), hotspotId: z.string().min(1).max(40) }).strict(),
  z.object({ kind: z.literal('examine'), characterId: IdSchema }).strict(),
])
export type TurnVia = z.infer<typeof TurnViaSchema>

export const TakeTurnRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    text: z.string().trim().min(1, 'Type what you want to do.').max(MAX_INPUT_CHARS),
    orientation: OrientationSchema,
    /** `adventure.turn` the client saw; a mismatch means another tab moved on (rejected). */
    expectedTurn: z.int().min(0).optional(),
    via: TurnViaSchema.optional(),
  })
  .strict()
export type TakeTurnRequest = z.infer<typeof TakeTurnRequestSchema>

export const TakeTurnResponseSchema = z.object({
  /** Log entry written (`turns/{n}`). */
  n: z.int().min(0),
  /** Story turn number after this turn. */
  turn: z.int().min(0),
  narration: z.string(),
  status: z.enum(['active', 'ended']),
})
export type TakeTurnResponse = z.infer<typeof TakeTurnResponseSchema>

/**
 * Direct actions the client may send (no LLM). `craft` needs an LLM-proposed result and is
 * handled by M5; the client can never supply the crafted item itself.
 */
export const ClientPlayerActionSchema = PlayerActionSchema.refine((a) => a.kind !== 'craft', {
  message: 'crafting is not available yet',
})
export type ClientPlayerAction = z.infer<typeof ClientPlayerActionSchema>

export const PlayerActionRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    action: ClientPlayerActionSchema,
    orientation: OrientationSchema,
  })
  .strict()
export type PlayerActionRequest = z.infer<typeof PlayerActionRequestSchema>

export const PlayerActionResponseSchema = z.object({
  /** Log entry written, or null when the action was rejected (nothing changed). */
  n: z.int().min(0).nullable(),
  status: z.enum(['accepted', 'clamped', 'rejected']),
  reason: z.string().nullable(),
  /** Plain-English result built from the engine's event summaries. */
  narration: z.string(),
})
export type PlayerActionResponse = z.infer<typeof PlayerActionResponseSchema>

export const RenameAdventureRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    title: z.string().trim().min(1, 'The title cannot be empty.').max(MAX_TITLE_CHARS),
  })
  .strict()
export type RenameAdventureRequest = z.infer<typeof RenameAdventureRequestSchema>

export const DeleteAdventureRequestSchema = z.object({ adventureId: AdventureIdSchema }).strict()
export type DeleteAdventureRequest = z.infer<typeof DeleteAdventureRequestSchema>

export const EnsureOrientationRequestSchema = z
  .object({ adventureId: AdventureIdSchema, orientation: OrientationSchema })
  .strict()
export type EnsureOrientationRequest = z.infer<typeof EnsureOrientationRequestSchema>

export const EnsureOrientationResponseSchema = z.object({
  /** True if the current room had no background for this orientation and one was queued. */
  changed: z.boolean(),
})
export type EnsureOrientationResponse = z.infer<typeof EnsureOrientationResponseSchema>

// ---------------------------------------------------------------- images (M3)

/** Asset ids are lowercase hex hashes. */
export const AssetIdSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[a-f0-9]+$/, 'invalid asset id')

/** Ask for a failed or deferred image (or the failed/deferred ancestor it waits on) to be generated again. */
export const RetryAssetRequestSchema = z.object({ assetId: AssetIdSchema }).strict()
export type RetryAssetRequest = z.infer<typeof RetryAssetRequestSchema>

export const RetryAssetResponseSchema = z.object({
  /**
   * queued: generation restarted (counts one image against today's limit);
   * busy: already ready, queued or generating, nothing to do;
   * daily_limit: the player's image limit for today is used up;
   * exhausted: too many failed attempts recently, try again later.
   */
  result: z.enum(['queued', 'busy', 'daily_limit', 'exhausted']),
  /** Asset that was actually re-queued (the failed parent when retrying a waiting edit). */
  assetId: z.string().nullable(),
})
export type RetryAssetResponse = z.infer<typeof RetryAssetResponseSchema>
