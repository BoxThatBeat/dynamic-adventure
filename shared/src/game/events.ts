import { z } from 'zod'
import { DiceRollSchema } from './dice'
import { ActSchema, CharacterRoleSchema, EndingOutcomeSchema, ItemSchema, OrientationSchema, PLAYER_ID, StatNameSchema, WearSlotSchema } from './state'

/**
 * Resolved events: what actually happened after the engine applied the rules. They are
 * persisted in turn records, fed to the narrator (which must describe them, never invent
 * outcomes), and drive the UI (dice log, toasts, image placeholders). Each event carries a
 * plain-English `summary` and the structured details behind it.
 */

// ---------------------------------------------------------------- image work (M3)

export const ASSET_SLOTS = ['background', 'scar', 'sprite', 'variant', 'icon'] as const

/** Where in the world state an image belongs; also identifies the parent of an edit. */
export const AssetTargetSchema = z.object({
  owner: z.enum(['room', 'character', 'item']),
  ownerId: z.string(),
  /** background/scar: rooms; sprite/variant: characters; icon: items. */
  slot: z.enum(ASSET_SLOTS),
  /** Scar id or variant key; null for base images. */
  key: z.string().nullable(),
  /** Set for room backgrounds and scars; null for sprites and item icons. */
  orientation: OrientationSchema.nullable(),
})
export type AssetTarget = z.infer<typeof AssetTargetSchema>

export const ImageRequestSchema = z.object({
  kind: z.enum(['background', 'sprite', 'sprite_variant', 'room_scar', 'item_icon']),
  target: AssetTargetSchema,
  /** Generation prompt (new images) or edit instruction (edits). */
  prompt: z.string(),
  artStyle: z.string(),
  /** Image to edit; null = generate from scratch. Resolve with `assetIdAt(world, parent)`. */
  parent: AssetTargetSchema.nullable(),
  transparent: z.boolean(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '3:4']),
})
export type ImageRequest = z.infer<typeof ImageRequestSchema>

// ---------------------------------------------------------------- shared parts

export const JsonScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

/** A value the engine changed to fit the rules. */
export const ClampSchema = z.object({
  field: z.string(),
  requested: JsonScalarSchema,
  applied: JsonScalarSchema,
  reason: z.string(),
})
export type Clamp = z.infer<typeof ClampSchema>

const Modifier = z.object({ source: z.string(), value: z.int() })
const nullableId = z.string().nullable()

/** The player numbers every change of which is announced (M12 player_changed). */
export const PLAYER_STATS = ['hp', 'maxHp', 'gold', 'might', 'agility', 'wits', 'armor'] as const
export const PlayerStatSchema = z.enum(PLAYER_STATS)
export type PlayerStat = z.infer<typeof PlayerStatSchema>

const ev = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), summary: z.string(), ...shape })

// ---------------------------------------------------------------- events

export const ResolvedEventSchema = z.discriminatedUnion('type', [
  ev('turn_started', { turn: z.int(), act: ActSchema }),
  ev('moved', { fromRoomId: z.string(), toRoomId: z.string(), exitId: z.string(), firstVisit: z.boolean() }),
  ev('room_created', { roomId: z.string(), name: z.string(), fromRoomId: nullableId, exitId: nullableId }),
  ev('checkpoint_taken', { roomId: z.string(), hp: z.int() }),
  ev('exit_unlocked', { roomId: z.string(), exitId: z.string(), itemId: nullableId }),
  ev('character_spawned', {
    characterId: z.string(),
    name: z.string(),
    roomId: z.string(),
    slotId: nullableId,
    hostile: z.boolean(),
    role: CharacterRoleSchema,
  }),
  ev('character_departed', { characterId: z.string(), name: z.string(), reason: z.string() }),
  ev('character_spoke', {
    characterId: z.string(),
    name: z.string(),
    line: z.string(),
    emotion: nullableId,
    /** From trust tier, for TTS style and the narrator. */
    toneHint: z.string(),
    /** Who is addressed: 'player' or a present character's id (M4; older records default to the player). */
    to: z.string().default(PLAYER_ID),
    /** Addressed character's name (null when speaking to the player). */
    toName: z.string().nullable().default(null),
  }),
  ev('memory_updated', { characterId: z.string() }),
  ev('trust_changed', {
    characterId: z.string(),
    before: z.int(),
    after: z.int(),
    requested: z.int(),
    tierBefore: z.string(),
    tierAfter: z.string(),
    reason: z.string(),
  }),
  ev('item_received', {
    item: ItemSchema,
    from: z.enum(['new', 'ground', 'character']),
    fromId: nullableId,
    /** Hotbar slot index, or null if it overflowed onto the ground. */
    slot: z.int().nullable(),
    overflow: z.boolean(),
    pricePaid: z.int(),
  }),
  ev('item_removed', {
    itemId: z.string(),
    itemName: z.string(),
    /** M21: 'sold' to a trader in the trade panel. */
    cause: z.enum(['taken', 'dropped', 'consumed', 'broken', 'crafted', 'sold']),
    toCharacterId: nullableId,
    payment: z.int(),
  }),
  ev('hotbar_rearranged', { from: z.int(), to: z.int() }),
  /**
   * M22: the player put a wearable on (from the hotbar onto its body slot; `swapped…` is what was
   * worn there before and went back to the hotbar) or took one off (back into the hotbar). Only the
   * player does this (the playerAction callable); the bonuses' effect is in player_changed events.
   */
  ev('item_worn', {
    itemId: z.string(),
    itemName: z.string(),
    slot: WearSlotSchema,
    change: z.enum(['equipped', 'removed']),
    swappedItemId: nullableId,
    swappedItemName: z.string().nullable(),
  }),
  ev('item_used', {
    itemId: z.string(),
    itemName: z.string(),
    effect: z.enum(['heal', 'unlock', 'check']),
    usesLeft: z.int().nullable(),
  }),
  ev('item_crafted', { inputIds: z.array(z.string()), inputNames: z.array(z.string()), item: ItemSchema, pairKey: z.string() }),
  ev('skill_check', {
    intent: z.string(),
    stat: StatNameSchema,
    difficulty: z.string(),
    dc: z.int(),
    itemId: nullableId,
    modifiers: z.array(Modifier),
    roll: DiceRollSchema,
    success: z.boolean(),
    margin: z.int(),
  }),
  ev('healed', { targetId: z.string(), amount: z.int(), hpAfter: z.int(), source: z.string() }),
  ev('damaged', {
    targetId: z.string(),
    sourceId: nullableId,
    amount: z.int(),
    hpBefore: z.int(),
    hpAfter: z.int(),
    cause: z.string(),
  }),
  ev('attack', {
    attackerId: z.string(),
    targetId: z.string(),
    weapon: z.string(),
    itemId: nullableId,
    roll: DiceRollSchema,
    /** What makes up roll.modifier (stat, weapon bonus), for the dice log (M6; older records: []). */
    modifiers: z.array(Modifier).default([]),
    defense: z.int(),
    hit: z.boolean(),
    critical: z.boolean(),
    damage: z.int(),
    damageRoll: DiceRollSchema.nullable(),
    targetHpAfter: z.int(),
  }),
  ev('combat_started', {
    roomId: z.string(),
    enemyIds: z.array(z.string()),
    initiative: z.array(DiceRollSchema),
    order: z.array(z.string()),
    /** Who opened the fight. */
    initiatorId: z.string(),
  }),
  ev('combatant_joined', { characterId: z.string(), initiative: DiceRollSchema }),
  ev('round_started', { round: z.int() }),
  ev('defended', { bonus: z.int() }),
  ev('flee_attempt', { roll: DiceRollSchema, success: z.boolean(), toRoomId: nullableId }),
  ev('character_defeated', { characterId: z.string(), name: z.string(), droppedItemIds: z.array(z.string()) }),
  /** truce: the last enemy stood down (make_peace, M6). */
  ev('combat_ended', { outcome: z.enum(['victory', 'fled', 'player_defeated', 'truce']), enemyIds: z.array(z.string()) }),
  /** A story turn during combat had no combat action: the player's turn passes and the enemies act (M6). */
  ev('combat_passed', {}),
  /** A hostile character stood down after a successful check (make_peace, M6). */
  ev('peace_made', { characterId: z.string(), name: z.string(), reason: z.string() }),
  /**
   * kind 'objective_lost' (M11): the primary objective's fail condition triggered. It runs the
   * very same flow as dying (a life, the checkpoint, defeat on the last one); only the words differ.
   */
  ev('player_died', { deaths: z.int(), livesLeft: z.int(), cause: z.string(), kind: z.enum(['died', 'objective_lost']).default('died') }),
  /**
   * An objective changed (M11). Only the engine emits these: added (accepted proposal), progress
   * (a gate ticked), waived (a gate dropped because the story moved on), milestone (an act's
   * milestone of the primary done), completed, failed, expired, placed (the engine put an
   * overdue thing into the story itself), setback (the primary's keep-alive condition broke but
   * lives were left: time turned back like after a death).
   */
  ev('objective_updated', {
    objectiveId: z.string(),
    objectiveKind: z.enum(['primary', 'secondary']),
    change: z.enum(['added', 'progress', 'waived', 'milestone', 'completed', 'failed', 'expired', 'placed', 'setback']),
    title: z.string(),
    gateId: z.string().nullable(),
    /** Player-facing words (gate label, reason, reward). */
    detail: z.string(),
  }),
  ev('checkpoint_restored', { roomId: z.string(), hp: z.int() }),
  /**
   * M13: the engine put in something the story owed because the storyteller was late: an ambush
   * (the act's fights), a trader, or a new way out of a room (places per act). The summary is in
   * fiction (the narrator tells it); the spawn, fight or exit itself has its own events.
   */
  ev('story_placed', { what: z.enum(['encounter', 'trader', 'way']), roomId: z.string(), characterId: nullableId, exitId: nullableId }),
  /**
   * M12: one of the player's numbers changed (health, max health, gold, a stat). Every such change
   * emits exactly this event, with the cause the player reads in a notice ("−3 health: the falling
   * beam"); the engine guarantees it (engine.ts auditPlayer). `kind` says what caused it:
   *  harm / healing (health), trade (gold for an item), reward (a quest's gold), restore (waking at
   *  the checkpoint), growth (improve_player), item (an item's stated effect), equipment (M22: putting
   *  a wearable on or taking it off), story (a change no rule announced; the engine's safety net,
   *  never expected). M22: before/after are the numbers as the player has them (worn bonuses included).
   */
  ev('player_changed', {
    stat: PlayerStatSchema,
    before: z.int(),
    after: z.int(),
    delta: z.int(),
    cause: z.string(),
    kind: z.enum(['harm', 'healing', 'trade', 'reward', 'restore', 'growth', 'item', 'equipment', 'story']),
  }),
  /** drawn: false when the paid-edit caps were used up (text only, no picture edit). */
  ev('room_scarred', { roomId: z.string(), scarId: z.string(), description: z.string(), drawn: z.boolean().default(true) }),
  /** drawn: a new sprite edit was requested (false: text only, or a free switch back to the base sprite). */
  ev('appearance_altered', { characterId: z.string(), variantKey: z.string(), description: z.string(), drawn: z.boolean().default(true) }),
  ev('tension_changed', { before: z.int(), after: z.int(), reason: z.string() }),
  /** maxHpGain: always 0 since M12 (an act change no longer touches health); older records may show 4. */
  ev('act_advanced', { from: ActSchema, to: ActSchema, forced: z.boolean(), reason: z.string(), maxHpGain: z.int().default(0) }),
  ev('adventure_ended', { outcome: EndingOutcomeSchema, epilogue: z.string(), turn: z.int() }),
  ev('image_requested', { request: ImageRequestSchema }),
])
export type ResolvedEvent = z.infer<typeof ResolvedEventSchema>
export type EventType = ResolvedEvent['type']
export type EventOf<T extends EventType> = Extract<ResolvedEvent, { type: T }>

export function imageRequestsOf(events: readonly ResolvedEvent[]): ImageRequest[] {
  return events.flatMap((e) => (e.type === 'image_requested' ? [e.request] : []))
}

// ---------------------------------------------------------------- call outcomes

export const CallStatusSchema = z.enum(['accepted', 'clamped', 'rejected'])

export const REJECTION_CODES = [
  'unknown_tool',
  'invalid_args',
  'not_found',
  'not_present',
  'illegal_move',
  'in_combat',
  'not_in_combat',
  'capacity',
  'too_early',
  'not_allowed',
  'insufficient_gold',
  'adventure_over',
  'superseded',
] as const
export const RejectionCodeSchema = z.enum(REJECTION_CODES)
export type RejectionCode = z.infer<typeof RejectionCodeSchema>

/** What happened to one proposed call (or direct player action). */
export const CallOutcomeSchema = z.object({
  index: z.int(),
  name: z.string(),
  status: CallStatusSchema,
  code: RejectionCodeSchema.nullable(),
  reason: z.string().nullable(),
  clamps: z.array(ClampSchema),
  /** Indices into the resolution's `events` produced by this call. */
  eventIndices: z.array(z.int()),
})
export type CallOutcome = z.infer<typeof CallOutcomeSchema>
