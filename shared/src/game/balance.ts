import type { Act, StatBlock } from './state'

/**
 * Every tunable number of the rules engine lives here. Change values, not code.
 */

export const HOTBAR_SIZE = 8
export const MAX_ROOMS = 40
export const MAX_EXITS_PER_ROOM = 6
export const MAX_HOTSPOTS_PER_ROOM = 10
export const MAX_GROUND_ITEMS = 12
export const MAX_ITEMS_PER_PROPOSAL = 4
export const MAX_CHARACTER_INVENTORY = 8
/** Lasting changes recorded per room (drawn or text-only); the story sees every one. */
export const MAX_SCARS_PER_ROOM = 6
/** Appearance changes recorded per character (drawn or text-only). */
export const MAX_VARIANTS_PER_CHARACTER = 6

/**
 * Paid image edits (M6). Every drawn scar is one background edit per generated orientation, and
 * every drawn appearance change is one sprite edit. Beyond these caps a change is still recorded
 * as text (the story stays consistent) but no picture is edited.
 */
export const MAX_DRAWN_SCARS_PER_ROOM = 3
export const MAX_DRAWN_SCARS_PER_ADVENTURE = 8
/** Includes the automatic "wounded" variant. Also bounds a sprite's edit chain depth. */
export const MAX_DRAWN_VARIANTS_PER_CHARACTER = 3
export const MAX_DRAWN_VARIANTS_PER_ADVENTURE = 12
/** alter_character_appearance with this key restores the original sprite (free: no new image). */
export const BASE_VARIANT_KEY = 'base'

export const MAX_ENEMIES_IN_COMBAT = 3
/** On this many deaths the adventure ends in defeat instead of restoring the checkpoint. */
export const MAX_DEATHS = 3
/** Emit a 'wounded' sprite-edit request the first time a character drops to half HP. */
export const AUTO_WOUNDED_VARIANT = true

export const TEXT_LIMITS = {
  name: 60,
  description: 600,
  roomDescription: 1000,
  prompt: 600,
  line: 400,
  /** Character memory summary (the schema allows 1500 for older saves; new writes are clamped here). */
  memory: 600,
  reason: 300,
  summary: 1000,
} as const

/**
 * Default character slots for every room (x = sprite centre, y = feet baseline, 0–1 of the
 * background image; scale multiplies SPRITE_HEIGHT in ../assets.ts). Array order is fill order:
 * two in front (left, right), then two smaller behind them nearer the centre.
 * Portrait feet sit at half the image height: on a phone the scene fills the screen and the
 * lower half is covered by the story panel; portrait background prompts keep that area as floor.
 */
export const DEFAULT_SLOTS = [
  { id: 'left', landscape: { x: 0.3, y: 0.9, scale: 1 }, portrait: { x: 0.28, y: 0.5, scale: 1 } },
  { id: 'right', landscape: { x: 0.7, y: 0.9, scale: 1 }, portrait: { x: 0.72, y: 0.5, scale: 1 } },
  // Portrait (M10, taller sprites): the third character stands in the gap between the two in front,
  // so on a 390 px phone a strip of them (face included) stays visible and tappable.
  { id: 'center-left', landscape: { x: 0.43, y: 0.82, scale: 0.8 }, portrait: { x: 0.5, y: 0.46, scale: 0.85 } },
  { id: 'center-right', landscape: { x: 0.57, y: 0.82, scale: 0.8 }, portrait: { x: 0.6, y: 0.44, scale: 0.8 } },
] as const

export const PLAYER_START_STATS: StatBlock = {
  maxHp: 20,
  hp: 20,
  might: 1,
  agility: 1,
  wits: 1,
  armor: 0,
  damage: { count: 1, sides: 3, bonus: 0 },
}
export const PLAYER_START_GOLD = 10
/** Longest player character name (M12); longer names are cut, see names.ts sanitisePlayerName. */
export const PLAYER_NAME_MAX = 24

/**
 * Earned growth (M12, the improve_player tool). Nothing changes merely because the act changed
 * (the old +4 max HP and full heal on every act change is gone); the storyteller raises a stat or
 * max health when the story earns it (training, a hard-won victory, a boon), with a reason the
 * player reads. The engine clamps the amount, how often and how high:
 *  - `perAct`: growths allowed in each act;
 *  - `minTurnsBetween`: story turns between two growths;
 *  - `statStep` / `maxHpStep`: most one growth can add (might, agility, wits / max health; a max
 *    health growth raises current health by the same amount);
 *  - `statCap` / `maxHpCap`: the highest a stat / max health may reach in each act.
 */
export const GROWTH = {
  perAct: { 1: 1, 2: 2, 3: 1 } as Record<Act, number>,
  minTurnsBetween: 4,
  statStep: 1,
  maxHpStep: 4,
  statCap: { 1: 2, 2: 3, 3: 4 } as Record<Act, number>,
  maxHpCap: { 1: 24, 2: 30, 3: 34 } as Record<Act, number>,
} as const

export interface ActBudget {
  /** Spawned characters (enemies and NPCs alike). */
  character: {
    maxHp: number
    statMin: number
    statMax: number
    armorMax: number
    /** Max average of the natural damage dice. */
    damageAvgMax: number
  }
  /** Given, spawned, looted and crafted items. */
  item: {
    weaponDamageAvgMax: number
    /** Tools and consumables may hurt a little (improvised use). */
    otherDamageAvgMax: number
    attackBonusMax: number
    armorMax: number
    healMax: number
    usesMax: number
    valueMax: number
  }
  /** `damage` tool and failed-check damage. */
  envDamageMax: number
  /** `heal` tool. */
  healMax: number
  /** Max gold changing hands in one call. */
  goldMax: number
}

export const ACT_BUDGETS: Record<Act, ActBudget> = {
  1: {
    character: { maxHp: 12, statMin: -2, statMax: 2, armorMax: 1, damageAvgMax: 4.5 },
    item: {
      weaponDamageAvgMax: 4.5,
      otherDamageAvgMax: 2.5,
      attackBonusMax: 1,
      armorMax: 1,
      healMax: 6,
      usesMax: 3,
      valueMax: 25,
    },
    envDamageMax: 4,
    healMax: 6,
    goldMax: 30,
  },
  2: {
    character: { maxHp: 22, statMin: -2, statMax: 3, armorMax: 2, damageAvgMax: 6.5 },
    item: {
      weaponDamageAvgMax: 6.5,
      otherDamageAvgMax: 2.5,
      attackBonusMax: 2,
      armorMax: 2,
      healMax: 10,
      usesMax: 3,
      valueMax: 60,
    },
    envDamageMax: 6,
    healMax: 10,
    goldMax: 80,
  },
  3: {
    character: { maxHp: 34, statMin: -2, statMax: 4, armorMax: 3, damageAvgMax: 8.5 },
    item: {
      weaponDamageAvgMax: 8.5,
      otherDamageAvgMax: 3.5,
      attackBonusMax: 3,
      armorMax: 3,
      healMax: 15,
      usesMax: 3,
      valueMax: 150,
    },
    envDamageMax: 9,
    healMax: 15,
    goldMax: 200,
  },
}

/** Bosses (role 'boss', act 2+ only) get extra HP and +1 to the stat cap. */
export const BOSS_HP_MULTIPLIER = 1.5
export const BOSS_MIN_ACT: Act = 2

export const TRUST = {
  min: -100,
  max: 100,
  /** Largest change one adjust_trust call may make. */
  maxDeltaPerCall: 20,
  /** Spawned non-hostile characters start within this range. */
  spawnMin: -50,
  spawnMax: 50,
  /** Hostile characters start at or below this. */
  hostileStartMax: -60,
  /** Attacking someone drops their trust to at most this. */
  attackedTrustMax: -60,
  /** make_peace lifts a hostile character's trust to at least this (wary, no longer hostile). */
  peaceTrustMin: -40,
  /** Tier thresholds (lower bound, inclusive). */
  tiers: { devoted: 60, friendly: 20, neutral: -19, distrustful: -59 },
} as const

/**
 * Character memory (M4). Each turn a character is involved in (spoke, was addressed, trust or
 * items changed, was attacked) adds one short note. Notes are folded into `memory` by one cheap
 * text-model call when the player leaves the character (or they pile up), so a whole encounter
 * costs at most one summary call per character.
 */
export const MEMORY = {
  /** Longest memory summary kept (characters). */
  maxChars: 600,
  /** Longest single encounter note. */
  noteMaxChars: 220,
  /** Pending notes kept per character; older ones are dropped if summaries keep failing. */
  maxNotes: 8,
  /** Summarise while the player is still with the character once this many notes pile up. */
  summariseAfterNotes: 6,
  /** Summary calls one turn may make (the rest wait for a later turn). */
  maxSummariesPerTurn: 2,
} as const

/**
 * Hotspot placement per orientation (M4). Portrait art keeps the lower half as plain floor
 * because the story sheet covers it on phones, so portrait hotspots live in the upper band.
 * The other orientation's rectangle is remapped between these bands (an approximation: both
 * pictures come from the same prompt but are composed independently; see remapRect).
 */
export const HOTSPOT_BANDS = {
  /** Vertical range (0–1 of the image) where tappable features sit. */
  /** Portrait top skips the phone header (about the top 9% of the screen). */
  portrait: { top: 0.1, bottom: 0.6 },
  landscape: { top: 0.04, bottom: 0.92 },
  /** Portrait art shows a narrower slice of the scene: x is pulled toward the centre by this factor. */
  portraitXSpread: 0.9,
} as const

export const SKILL_DCS = { trivial: 5, easy: 8, medium: 12, hard: 15, very_hard: 18 } as const

export const SKILL = {
  /** Per helpful tag the item actually has. */
  tagBonus: 2,
  maxTagBonus: 4,
  /** Per hindering tag the item has. */
  tagPenalty: 2,
  /** Helpful tags were named but the item has none of them. */
  improvisedPenalty: 3,
  /** Fragile items break when a check fails by this much or more. */
  fragileBreakMargin: 5,
} as const

export const COMBAT = {
  baseDefense: 10,
  defendBonus: 2,
  fleeBaseDc: 10,
  /** Safety cap on enemy turns processed in one call. */
  maxEnemyTurnsPerCall: 12,
} as const

// ---------------------------------------------------------------- objectives (M11)

/** Gates in each act's milestone of the primary objective (extra proposed gates are dropped). */
export const PRIMARY_GATES_PER_ACT = 2
/** Gates a side objective must have. */
export const SECONDARY_GATES = { min: 1, max: 2 } as const
/** Side objectives active at once; propose_objective is refused above this. */
export const MAX_ACTIVE_SECONDARIES = 3
/** All objectives an adventure keeps (primary + every side objective ever accepted). */
export const MAX_OBJECTIVES = 16
/** "Keep X alive" conditions on one objective. */
export const MAX_FAIL_CONDITIONS = 2

/**
 * Debts: things an active objective needs that the storyteller has not put in the story yet.
 * Each has a due turn (shown to the storyteller); from the due turn the context says "overdue",
 * and `graceTurns` later the engine places it itself at the start of a turn (current room, or a
 * neighbour). A debt never fails the player: if even the engine cannot place it, the step is waived.
 */
export const DEBT = {
  /** Turns into the act by which the primary's current-milestone things must exist. */
  primaryDueTurns: { 1: 5, 2: 6, 3: 3 } as Record<Act, number>,
  /** Turns after a side objective was accepted. */
  secondaryDueTurns: 4,
  /** Turns past the due turn before the engine places the thing itself. */
  graceTurns: 2,
} as const

/**
 * Stall counter: story turns without progress on the primary's current milestone. From `hintAfter`
 * the storyteller is told to give a clear hint; from `easeAfter` to lower a barrier, and skill
 * checks are one difficulty step easier until progress is made.
 */
export const STALL = { hintAfter: 4, easeAfter: 7 } as const

/**
 * Rush counter: a milestone finished in fewer than `fraction` × the act's minimum turns raises
 * tension by `tension` (the context then asks for a complication before the act may move on).
 */
export const RUSH = { fraction: 0.5, tension: 10 } as const

export interface ActPacing {
  /** Turns spent in the act before advance_act is accepted. */
  minTurns: number
  /** advance_act needs this tension… */
  advanceTension: number
  /** …or this many turns in the act. */
  relaxAfterTurns: number
  /** startTurn advances the act automatically after this many turns. */
  forceAfterTurns: number
  /** Tension is reset to this when the act begins. */
  startTension: number
}

export const PACING = {
  acts: {
    1: { minTurns: 7, advanceTension: 35, relaxAfterTurns: 10, forceAfterTurns: 13, startTension: 10 },
    2: { minTurns: 9, advanceTension: 60, relaxAfterTurns: 13, forceAfterTurns: 16, startTension: 35 },
    3: { minTurns: 4, advanceTension: 100, relaxAfterTurns: 99, forceAfterTurns: 99, startTension: 60 },
  } satisfies Record<Act, ActPacing>,
  /** end_adventure needs act 3, ≥ acts[3].minTurns in it, and this many turns overall. */
  minTotalTurnsToEnd: 25,
  /** From here the pacing directive says to resolve the story now. */
  softTurnLimit: 40,
  /**
   * M7: if the story is still running at the end of this turn (and no fight is on), the turn
   * pipeline closes it itself with a bittersweet ending (forceEnding). The storyteller is warned
   * from softTurnLimit on, so this is only a safety net for a storyteller that never wraps up.
   */
  forceEndTurn: 45,
  /** From here end_adventure is accepted in any act, and a forced ending ends a fight too. */
  hardTurnLimit: 50,
  /** Tension added by startTurn each story turn. */
  tensionPerTurn: 3,
  /** Largest change one adjust_tension call may make. */
  adjustTensionMax: 10,
  deltas: {
    combatStarted: 8,
    enemyDefeated: -6,
    combatFled: 4,
    skillFailure: 3,
    skillSuccess: -2,
    playerDied: 5,
    playerHurtPerHp: 0.5,
  },
} as const
