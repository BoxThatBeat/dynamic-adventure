import { z } from 'zod'
import { ACCESS_LEVELS, AccessRequestSummarySchema } from './access'
import { ArtStyleIdSchema } from './artStyles'
import { KeySummarySchema } from './byok'
import { PlayerActionSchema } from './game/engine'
import { TradeActionSchema } from './game/trade'
import { IdSchema, OrientationSchema, PresetSchema } from './game/state'
import { SettingsDocSchema, SettingsPatchSchema } from './settings'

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
  craftItems: 'craftItems',
  speakLine: 'speakLine',
  updateSettings: 'updateSettings',
  getAllowances: 'getAllowances',
  getAccess: 'getAccess',
  /** M15: the finished adventure's storybook (written once by the model, then cached). */
  getStorybook: 'getStorybook',
  /** M18: store (or replace) the caller's own Gemini API key (M19: approved or owner-funded only). */
  setGeminiKey: 'setGeminiKey',
  /** M18: delete the caller's own Gemini API key (M19: approved or owner-funded only). */
  removeGeminiKey: 'removeGeminiKey',
  /** M19: ask the owner for access; with getAccess, the only callable an unapproved account may use. */
  requestAccess: 'requestAccess',
  /** M19, admin only (re-checked server-side on every call): the admin page's lists. */
  adminListAccess: 'adminListAccess',
  /** M19, admin only: approve (own key or owner's key) or decline a pending request. */
  adminDecideRequest: 'adminDecideRequest',
  /** M19, admin only: switch someone between their own key and the owner's key. */
  adminSetFunding: 'adminSetFunding',
  /** M19, admin only: take someone's access away (and delete their stored key). */
  adminRevokeAccess: 'adminRevokeAccess',
  /** M21: buy from or sell to a trader in the room (code only: no model call, no daily turn). */
  tradeItem: 'tradeItem',
} as const

export type CallableName = (typeof CALLABLES)[keyof typeof CALLABLES]

/** Longest free-text input a player may send in one turn. */
export const MAX_INPUT_CHARS = 500
/** Longest optional premise on the new-game screen. */
export const MAX_PREMISE_CHARS = 500
export const MAX_TITLE_CHARS = 100
/** Longest raw name the createAdventure request accepts (it is then sanitised to PLAYER_NAME_MAX). */
export const MAX_PLAYER_NAME_INPUT = 60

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
    /**
     * The player character's name (M12; optional, empty = a random one). Untrusted: the server
     * keeps only letters, spaces, apostrophes, hyphens and full stops, at most PLAYER_NAME_MAX
     * (sanitisePlayerName).
     */
    playerName: z.string().max(MAX_PLAYER_NAME_INPUT).optional(),
    /**
     * M17: an art style from the shared ART_STYLES list. Absent (the "Default" option) means no
     * style is sent and the preset's own art line is used, exactly as before. Unknown ids are refused.
     */
    artStyle: ArtStyleIdSchema.optional(),
  })
  .strict()
export type CreateAdventureRequest = z.infer<typeof CreateAdventureRequestSchema>

export const CreateAdventureResponseSchema = z.object({ adventureId: z.string().min(1) })
export type CreateAdventureResponse = z.infer<typeof CreateAdventureResponseSchema>

/**
 * Where a turn's text came from (M4), so the orchestrator knows what it is about:
 *  - reply:   typed text addressed to a present character (speech bubble Reply / character Talk);
 *  - hotspot: the player tapped a scene hotspot (text = hotspotActionText);
 *  - examine: the player tapped a character's Examine (text = examineCharacterText);
 *  - use:     a hotbar item was selected (M5): the text uses `itemId`, optionally on a tapped
 *             hotspot (`hotspotId`) or a character (`characterId`: card "Use", or typed while
 *             talking to them). Typed text keeps the player's words; taps use itemUseText.
 * A target that is no longer present when the turn runs is ignored (the text still plays); an
 * item no longer in the hotbar drops the whole `via`.
 */
export const TurnViaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reply'), characterId: IdSchema }).strict(),
  z.object({ kind: z.literal('hotspot'), hotspotId: z.string().min(1).max(40) }).strict(),
  z.object({ kind: z.literal('examine'), characterId: IdSchema }).strict(),
  z
    .object({
      kind: z.literal('use'),
      itemId: IdSchema,
      hotspotId: z.string().min(1).max(40).optional(),
      characterId: IdSchema.optional(),
      /** True when the text is a tap's (itemUseText), false/absent when the player typed it. */
      tap: z.boolean().optional(),
    })
    .strict(),
])
export type TurnVia = z.infer<typeof TurnViaSchema>

export const TakeTurnRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    text: z.string().trim().min(1, 'Type what you want to do.').max(MAX_INPUT_CHARS),
    orientation: OrientationSchema,
    /**
     * `adventure.turn` the client saw; a mismatch means another tab moved on (rejected). Required
     * (M8): without it a duplicated submit could be played twice.
     */
    expectedTurn: z.int().min(0),
    via: TurnViaSchema.optional(),
  })
  .strict()
export type TakeTurnRequest = z.infer<typeof TakeTurnRequestSchema>

export const TakeTurnResponseSchema = z.object({
  /** Log entry written (`turns/{n}`); null when the input was rejected (nothing written). */
  n: z.int().min(0).nullable(),
  /** Story turn number after this turn. */
  turn: z.int().min(0),
  narration: z.string(),
  status: z.enum(['active', 'ended']),
  /**
   * M12: the storyteller rejected the input (reject_input: it declared an outcome, narrated the
   * world or gave orders instead of attempting something or replying). Nothing changed: no turn
   * was used, no log entry written, the daily turn is given back. The client keeps the text.
   */
  rejected: z.boolean().default(false),
})
export type TakeTurnResponse = z.infer<typeof TakeTurnResponseSchema>

/**
 * Direct actions the client may send (no LLM). `craft` carries the crafted item itself, which
 * the client must never supply: crafting goes through the `craftItems` callable instead.
 */
export const ClientPlayerActionSchema = PlayerActionSchema.refine((a) => a.kind !== 'craft', {
  message: 'use craftItems to combine items',
}).refine((a) => a.kind !== 'buy' && a.kind !== 'sell', { message: 'use tradeItem to buy or sell' })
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

// ---------------------------------------------------------------- trading (M21)

/**
 * Buy one of a present trader's wares, or sell them a hotbar item. Resolved by the rules engine in
 * one transaction (prices: balance.ts buyPrice / sellPrice); no model call, no daily turn, and the
 * story turn counter does not move. A refused trade writes nothing (`status: 'rejected'`, `reason`).
 */
export const TradeItemRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    action: TradeActionSchema,
    orientation: OrientationSchema,
  })
  .strict()
export type TradeItemRequest = z.infer<typeof TradeItemRequestSchema>

export const TradeItemResponseSchema = PlayerActionResponseSchema
export type TradeItemResponse = z.infer<typeof TradeItemResponseSchema>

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

// ---------------------------------------------------------------- crafting (M5)

/**
 * Combine two hotbar items. The server looks up the global recipe for the pair of names
 * (`recipes/{recipePairKey}`) and asks the model only on a miss; the result is clamped to the
 * current act's budget. Respects the turn lock; a model failure changes nothing.
 */
export const CraftItemsRequestSchema = z
  .object({
    adventureId: AdventureIdSchema,
    itemIdA: IdSchema,
    itemIdB: IdSchema,
    orientation: OrientationSchema,
  })
  .strict()
  .refine((r) => r.itemIdA !== r.itemIdB, { message: 'Pick two different items.' })
export type CraftItemsRequest = z.infer<typeof CraftItemsRequestSchema>

export const CraftItemsResponseSchema = z.object({
  /**
   * crafted: the new item is in the hotbar (log entry `n`);
   * refused: the pair cannot be combined (`reason`; cached, nothing changed);
   * rejected: the rules refused (e.g. during combat; nothing changed).
   */
  status: z.enum(['crafted', 'refused', 'rejected']),
  n: z.int().min(0).nullable(),
  /** Id and name of the crafted item. */
  itemId: z.string().nullable(),
  itemName: z.string().nullable(),
  /** True if the recipe came from the global cache (no model call). */
  cached: z.boolean(),
  reason: z.string().nullable(),
  narration: z.string(),
})
export type CraftItemsResponse = z.infer<typeof CraftItemsResponseSchema>

// ---------------------------------------------------------------- images (M3)

/** Asset ids are lowercase hex hashes. */
export const AssetIdSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[a-f0-9]+$/, 'invalid asset id')

/** Ask for a failed or deferred image (or the failed/deferred ancestor it waits on) to be generated again. */
export const RetryAssetRequestSchema = z.object({ adventureId: AdventureIdSchema, assetId: AssetIdSchema }).strict()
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

// ---------------------------------------------------------------- settings (M8)

/** Change some player settings (see settings.ts); returns the complete stored settings. */
export const UpdateSettingsRequestSchema = z.object({ patch: SettingsPatchSchema }).strict()
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>

export const UpdateSettingsResponseSchema = z.object({ settings: SettingsDocSchema })
export type UpdateSettingsResponse = z.infer<typeof UpdateSettingsResponseSchema>

// ---------------------------------------------------------------- daily allowances (M9)

/** Read-only view of the player's daily allowances for the settings screen. No input. */
export const GetAllowancesRequestSchema = z.object({}).strict()
export type GetAllowancesRequest = z.infer<typeof GetAllowancesRequestSchema>

const AllowanceSchema = z.object({ used: z.int().min(0), limit: z.int().min(0) })
export const GetAllowancesResponseSchema = z.object({
  /** Story turns and new adventures. */
  turns: AllowanceSchema,
  /** New pictures (cache misses). */
  images: AllowanceSchema,
  /** Voice units (a line = 1; narration 1 per 500 characters). */
  voice: AllowanceSchema,
  /** New character themes. */
  music: AllowanceSchema,
  /** When all of them reset (next UTC midnight). */
  resetsAtMs: z.number(),
})
export type GetAllowancesResponse = z.infer<typeof GetAllowancesResponseSchema>

// ---------------------------------------------------------------- access (allowlist)

/**
 * Who is the signed-in caller to the game? No input. Never throws for someone who is not let in
 * (the answer is `allowed: false`), so the client can show the request screen (M19), the key
 * screen (approved, no working key yet) or the not-invited screen; every callable except
 * `getAccess` and `requestAccess` refuses such a caller with `permission-denied` / `not_invited`.
 */
export const GetAccessRequestSchema = z.object({}).strict()
export type GetAccessRequest = z.infer<typeof GetAccessRequestSchema>

/**
 * Why access was refused: not let in (M19: not approved by the admin), the sign-in cannot be
 * matched to an address safely, (M18) the player's own key stopped working (Google refused it
 * during play), or (M19) approved for their own key but none is stored yet.
 */
export const ACCESS_DENIALS = ['not_invited', 'no_email', 'email_unverified', 'wrong_provider', 'key_invalid', 'key_needed'] as const
export type AccessDenial = (typeof ACCESS_DENIALS)[number]

export const GetAccessResponseSchema = z.object({
  allowed: z.boolean(),
  /** The address the server matched (lower-cased), or null when the token carries none. */
  email: z.string().nullable(),
  reason: z.enum(ACCESS_DENIALS).nullable(),
  /**
   * M18: how the caller is let in: on the guest list (the owner's key pays), with their own key,
   * or (emulator only) because the list is not enforced. Null when refused.
   */
  via: z.enum(['allowlist', 'key', 'bypass']).nullable().optional(),
  /** M18: the caller's stored key, if any (never the key itself). */
  key: KeySummarySchema.nullable().optional(),
  /** M19: owner-funded, approved (own key), or neither. */
  level: z.enum(ACCESS_LEVELS).optional(),
  /** M19: may open the admin page (the admin callables check again on every call). */
  admin: z.boolean().optional(),
  /** M19: the caller's own access request, when they are not let in (null: none, or may ask again). */
  request: AccessRequestSummarySchema.nullable().optional(),
  /** M19, admins only: requests waiting for a decision (the user-menu badge). */
  pendingRequests: z.number().nullable().optional(),
})
export type GetAccessResponse = z.infer<typeof GetAccessResponseSchema>

// ---------------------------------------------------------------- errors (M8)

/**
 * Machine-readable reasons in HttpsError.details.reason. The client switches on these; limits
 * also carry `details.retryAfterMs` (rate_limited) or `details.resetsAtMs` (daily_quota).
 */
export const ERROR_REASONS = {
  savesFull: 'saves_full',
  dailyQuota: 'daily_quota',
  rateLimited: 'rate_limited',
  turnInProgress: 'turn_in_progress',
  staleTurn: 'stale_turn',
  ended: 'adventure_ended',
  storyteller: 'storyteller_unavailable',
  /** The caller's Google account is not on the allowlist (or cannot be matched to it). */
  notInvited: 'not_invited',
  /** M15: the storybook is only written for a finished adventure. */
  notEnded: 'adventure_not_ended',
  /** M15: another request is still writing this storybook (try again shortly). */
  storybookBusy: 'storybook_busy',
  /** M18: a call on the player's own Gemini key failed (`details.problem`: KEY_PROBLEMS). */
  geminiKey: 'gemini_key',
  /** M19: an admin callable called by someone who is not the admin. */
  notAdmin: 'not_admin',
  /** M19: too many access requests waiting or sent today: try again later. */
  requestsFull: 'requests_full',
} as const
export type ErrorReason = (typeof ERROR_REASONS)[keyof typeof ERROR_REASONS]
