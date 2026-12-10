import type { Act, Adventure, PacingProfile, StatBlock } from './state'

/**
 * Every tunable number of the rules engine lives here. Change values, not code.
 */

export const HOTBAR_SIZE = 8
export const MAX_ROOMS = 40
export const MAX_EXITS_PER_ROOM = 6
/**
 * Hotspots kept per room (M13: the storyteller is asked for 3-5; more would cover each other and the
 * characters on a 390 px phone, so extras are dropped). See world.ts arrangeHotspots.
 */
export const MAX_HOTSPOTS_PER_ROOM = 5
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
/** M13: 8 → 12 (twice as many rooms per adventure). */
export const MAX_DRAWN_SCARS_PER_ADVENTURE = 12
/** Includes the automatic "wounded" variant. Also bounds a sprite's edit chain depth. */
export const MAX_DRAWN_VARIANTS_PER_CHARACTER = 3
/** M13: 12 → 16 (more fights, so more automatic wounded looks). */
export const MAX_DRAWN_VARIANTS_PER_ADVENTURE = 16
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
 *
 * M20 (playtest: "characters stand too high"): portrait feet are on a ground line near the bottom,
 * where portrait backgrounds are asked to draw open ground (images/prompts.ts), so the figures stand
 * in the lower part of the scene. Before, portrait feet were at half the picture's height: that
 * suited the old phone layout, whose story sheet covered the lower half, but since M16 the phone
 * shows the whole picture, so the characters floated in its upper half (and M10's taller sprites
 * lifted their heads into the top quarter). Landscape feet were already near the bottom.
 * Older rooms stored the old portrait positions; RoomSchema moves them to these (LEGACY_PORTRAIT_FEET_MAX).
 */
export const DEFAULT_SLOTS = [
  { id: 'left', landscape: { x: 0.3, y: 0.9, scale: 1 }, portrait: { x: 0.28, y: 0.86, scale: 1 } },
  { id: 'right', landscape: { x: 0.7, y: 0.9, scale: 1 }, portrait: { x: 0.72, y: 0.86, scale: 1 } },
  // Portrait (M10, taller sprites): the third character stands in the gap between the two in front,
  // so on a 390 px phone a strip of them (face included) stays visible and tappable.
  { id: 'center-left', landscape: { x: 0.43, y: 0.82, scale: 0.8 }, portrait: { x: 0.5, y: 0.82, scale: 0.85 } },
  { id: 'center-right', landscape: { x: 0.57, y: 0.82, scale: 0.8 }, portrait: { x: 0.6, y: 0.8, scale: 0.8 } },
] as const

/**
 * Portrait feet at or above this line (0–1 of the picture) are a pre-M20 default slot (0.5, 0.46,
 * 0.44); such stored slots are read as today's DEFAULT_SLOTS position (state.ts CharacterSlotSchema).
 */
export const LEGACY_PORTRAIT_FEET_MAX = 0.5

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
 * M13 (adventures twice as long): growths per act 1/2/1 → 2/3/2 and spacing 4 → 6 turns, so growth
 * per story turn stays about the same; the caps are unchanged (they follow the act budgets, which
 * did not change). Old saves keep LEGACY_GROWTH (see RULES).
 */
export interface GrowthRules {
  perAct: Record<Act, number>
  minTurnsBetween: number
  statStep: number
  maxHpStep: number
  statCap: Record<Act, number>
  maxHpCap: Record<Act, number>
}

export const GROWTH: GrowthRules = {
  perAct: { 1: 2, 2: 3, 3: 2 },
  minTurnsBetween: 6,
  statStep: 1,
  maxHpStep: 4,
  statCap: { 1: 2, 2: 3, 3: 4 },
  maxHpCap: { 1: 24, 2: 30, 3: 34 },
}

/** M12 growth, kept for adventures created before M13. */
export const LEGACY_GROWTH: GrowthRules = { ...GROWTH, perAct: { 1: 1, 2: 2, 3: 1 }, minTurnsBetween: 4 }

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
  /**
   * M22: one wearable's bonuses while worn (clothing, armour, accessories). Each bonus is at most
   * its max, and together they cost at most `pointsMax` points: 1 per point of armour, might,
   * agility or wits, 1 per 2 points of max health (rounded up). See budgets.ts clampWear.
   */
  wear: {
    armorMax: number
    statMax: number
    maxHpMax: number
    pointsMax: number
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
    wear: { armorMax: 1, statMax: 1, maxHpMax: 2, pointsMax: 2 },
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
    wear: { armorMax: 2, statMax: 1, maxHpMax: 4, pointsMax: 3 },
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
    wear: { armorMax: 2, statMax: 2, maxHpMax: 6, pointsMax: 4 },
    envDamageMax: 9,
    healMax: 15,
    goldMax: 200,
  },
}

/**
 * M22: the most everything worn together adds to the player (whatever the act; summed over the six
 * slots, then capped). Not tied to the act, so an act change never moves the player's numbers.
 * Armour from worn items stacks with the best armour carried in the hotbar (world.ts playerDefense).
 */
export const WORN_MAX = { armor: 3, might: 2, agility: 2, wits: 2, maxHp: 8 } as const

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
 * Trading with a trader (M21): the player buys and sells in the game's trade panel, and these
 * formulas alone decide the prices (no storyteller call). Both follow the item's value and the
 * trader's trust in the player, in steps of 5 %:
 *  - buying costs value × (100 − trust/2) %: 150 % at trust −100, 100 % at 0, 50 % at +100,
 *    rounded, and never less than `minBuyPrice`;
 *  - selling pays value × (30 + trust/10) %: 20 % at trust −100, 30 % at 0, 40 % at +100, rounded
 *    down (a trader pays nothing for what is worth too little).
 * The most a trader ever pays (40 %) is below the least anything ever costs (50 %), so buying
 * something and selling it back always loses gold, whatever the trust: there is no money loop.
 */
export const TRADE = {
  minBuyPrice: 1,
  buyPercentAtNeutral: 100,
  /** Percent of value off the buy price per point of trust (and added per point of distrust). */
  buyPercentPerTrust: 0.5,
  sellPercentAtNeutral: 30,
  sellPercentPerTrust: 0.1,
  /** Percentages move in steps of this many points (as the tiers' price words do). */
  percentStep: 5,
} as const

function tradeTrust(trust: number): number {
  return Math.min(TRUST.max, Math.max(TRUST.min, Math.round(Number.isFinite(trust) ? trust : 0)))
}

const stepped = (percent: number) => Math.round(percent / TRADE.percentStep) * TRADE.percentStep

/** Percent of an item's value a trader charges at this trust (150 … 50). */
export function buyPercent(trust: number): number {
  return stepped(TRADE.buyPercentAtNeutral - tradeTrust(trust) * TRADE.buyPercentPerTrust)
}

/** Percent of an item's value a trader pays at this trust (20 … 40). */
export function sellPercent(trust: number): number {
  return stepped(TRADE.sellPercentAtNeutral + tradeTrust(trust) * TRADE.sellPercentPerTrust)
}

const itemValue = (value: number) => Math.max(0, Math.round(Number.isFinite(value) ? value : 0))

/** Gold the player pays a trader for an item of this value (M21). */
export function buyPrice(value: number, trust: number): number {
  return Math.max(TRADE.minBuyPrice, Math.round((itemValue(value) * buyPercent(trust)) / 100))
}

/** Gold a trader pays the player for an item of this value (M21); 0 = not worth their while. */
export function sellPrice(value: number, trust: number): number {
  return Math.floor((itemValue(value) * sellPercent(trust)) / 100)
}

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

/**
 * M13: horizontal margin (0-1 of the image) kept clear of hotspots, because the picture is
 * cropped at the sides when the screen is narrower than it: a 390×844 phone shows about x 0.09-0.91
 * of the 9:16 picture (a 360×800 one 0.1-0.9), a 1440×1024 desktop scene (log open) about 0.1-0.9
 * of the 16:9 one. Keeping hotspots inside 0.1-0.9 keeps them whole on all of these.
 */
export const HOTSPOT_SIDE_MARGIN = { portrait: 0.1, landscape: 0.1 } as const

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

/**
 * Gates in each act's milestone of the primary objective (extra proposed gates are dropped).
 * M13: 2 → 3, for acts twice as long (applies when an adventure is created; old saves keep theirs).
 */
export const PRIMARY_GATES_PER_ACT = 3
/** Gates a side objective must have. */
export const SECONDARY_GATES = { min: 1, max: 2 } as const
/** Side objectives active at once; propose_objective is refused above this. */
export const MAX_ACTIVE_SECONDARIES = 3
/** All objectives an adventure keeps (primary + every side objective ever accepted). */
export const MAX_OBJECTIVES = 16
/** "Keep X alive" conditions on one objective. */
export const MAX_FAIL_CONDITIONS = 2

/**
 * Debts: things the story owes the player that the storyteller has not put in yet (M11: what an
 * active objective needs; M13 also: the act's fights and a trader, see ENCOUNTERS and TRADER).
 * Each has a due turn (shown to the storyteller); from the due turn the context says "overdue",
 * and `graceTurns` later the engine places it itself at the start of a turn. A debt never fails
 * the player: if even the engine cannot place an objective's thing, the step is waived.
 */
export interface DebtRules {
  /** Turns into the act by which the primary's current-milestone things must exist. */
  primaryDueTurns: Record<Act, number>
  /** Turns after a side objective was accepted. */
  secondaryDueTurns: number
  /** Turns past the due turn before the engine places the thing itself. */
  graceTurns: number
}

/** M13: due turns doubled with the acts (5/6/3 → 10/12/6); side quests 4 → 6 (still short errands); grace 2 → 3. */
export const DEBT: DebtRules = {
  primaryDueTurns: { 1: 10, 2: 12, 3: 6 },
  secondaryDueTurns: 6,
  graceTurns: 3,
}
export const LEGACY_DEBT: DebtRules = { primaryDueTurns: { 1: 5, 2: 6, 3: 3 }, secondaryDueTurns: 4, graceTurns: 2 }

/**
 * Stall counter: story turns without progress on the primary's current milestone. From `hintAfter`
 * the storyteller is told to give a clear hint; from `easeAfter` to lower a barrier, and skill
 * checks are one difficulty step easier until progress is made. M13: 4/7 → 7/12 (longer acts,
 * three steps per act instead of two).
 */
export interface StallRules {
  hintAfter: number
  easeAfter: number
}
export const STALL: StallRules = { hintAfter: 7, easeAfter: 12 }
export const LEGACY_STALL: StallRules = { hintAfter: 4, easeAfter: 7 }

/**
 * Rush counter: a milestone finished in fewer than `fraction` × the act's minimum turns raises
 * tension by `tension` (the context then asks for a complication before the act may move on).
 * Unchanged in M13 (the act minimums it scales with doubled).
 */
export const RUSH = { fraction: 0.5, tension: 10 } as const

/**
 * Places (M13): an act may not advance until the player has reached this many places in it for
 * the first time (act 1 counts the starting room). Never strands the player: the engine opens a
 * new way out of the current room when they have found nothing new for `openWayAfter` turns and
 * no unexplored way is left here, the act still moves on when it is forced (PACING), and the rule
 * lapses once the world is full (MAX_ROOMS). From `nudgeAfter` turns without a new place the
 * storyteller is asked to make a way onward inviting.
 */
export interface RoomRules {
  minPerAct: Record<Act, number>
  nudgeAfter: number
  openWayAfter: number
}
export const ROOMS: RoomRules = { minPerAct: { 1: 5, 2: 5, 3: 0 }, nudgeAfter: 4, openWayAfter: 6 }

/**
 * Fights (M13): each act owes this many hostile encounters (a fight that actually starts), due the
 * given number of turns into the act. The storyteller is told; `DEBT.graceTurns` after a due turn
 * passes without a fight, the engine stages an ambush itself at the start of a turn (a foe at about
 * half the act's limits, so it stays winnable; never during a fight, never while the player is
 * below half health, never with a character a quest needs). One per turn at most.
 */
export interface EncounterRules {
  dueTurns: Record<Act, readonly number[]>
}
/** Fights kept in adventure.encounters (oldest dropped first; only the current act's are counted). */
export const MAX_ENCOUNTER_LOG = 60

export const ENCOUNTERS: EncounterRules = { dueTurns: { 1: [6, 12], 2: [5, 11, 16], 3: [4] } }

/**
 * Trader (M13): someone who buys and sells must be in the story (an active, non-hostile merchant
 * anywhere) by this many turns into acts 1 and 2 (null: not owed in that act). Late, the engine
 * places one in the current room with a few goods clamped to the act budget.
 */
export interface TraderRules {
  dueTurns: Record<Act, number | null>
}
export const TRADER: TraderRules = { dueTurns: { 1: 8, 2: 6, 3: null } }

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

export interface PacingRules {
  acts: Record<Act, ActPacing>
  /** end_adventure needs act 3, ≥ acts[3].minTurns in it, and this many turns overall. */
  minTotalTurnsToEnd: number
  /** From here the pacing directive says to resolve the story now. */
  softTurnLimit: number
  /**
   * M7: if the story is still running at the end of this turn (and no fight is on), the turn
   * pipeline closes it itself with a bittersweet ending (forceEnding). The storyteller is warned
   * from softTurnLimit on, so this is only a safety net for a storyteller that never wraps up.
   */
  forceEndTurn: number
  /** From here end_adventure is accepted in any act, and a forced ending ends a fight too. */
  hardTurnLimit: number
  /**
   * Tension added by startTurn each story turn. May be fractional: turn t adds
   * floor(t × rate) − floor((t − 1) × rate), so 1.5 alternates 1 and 2 (see tensionRise).
   */
  tensionPerTurn: number
  /** Largest change one adjust_tension call may make. */
  adjustTensionMax: number
  /** Per-event tension changes (summed per engine call, then rounded). */
  deltas: {
    combatStarted: number
    enemyDefeated: number
    combatFled: number
    skillFailure: number
    skillSuccess: number
    playerDied: number
    playerHurtPerHp: number
  }
}

/**
 * Pacing of adventures created from M13 on: twice as long as before (the owner's "twice as long,
 * twice as many rooms"). Every turn count doubled (acts, ending window, forced limits); tension per
 * turn and per event halved, so each act still climbs from its start tension to its advance
 * tension over its (now doubled) length and the arc lands as before.
 */
export const PACING: PacingRules = {
  acts: {
    1: { minTurns: 14, advanceTension: 35, relaxAfterTurns: 20, forceAfterTurns: 26, startTension: 10 },
    2: { minTurns: 18, advanceTension: 60, relaxAfterTurns: 26, forceAfterTurns: 32, startTension: 35 },
    3: { minTurns: 8, advanceTension: 100, relaxAfterTurns: 999, forceAfterTurns: 999, startTension: 60 },
  },
  minTotalTurnsToEnd: 50,
  softTurnLimit: 80,
  forceEndTurn: 90,
  hardTurnLimit: 100,
  tensionPerTurn: 1.5,
  adjustTensionMax: 10,
  deltas: {
    combatStarted: 4,
    enemyDefeated: -3,
    combatFled: 2,
    skillFailure: 1.5,
    skillSuccess: -1,
    playerDied: 3,
    playerHurtPerHp: 0.25,
  },
}

/** M7–M12 pacing (about 25–45 turns), kept for adventures created before M13. */
export const LEGACY_PACING: PacingRules = {
  acts: {
    1: { minTurns: 7, advanceTension: 35, relaxAfterTurns: 10, forceAfterTurns: 13, startTension: 10 },
    2: { minTurns: 9, advanceTension: 60, relaxAfterTurns: 13, forceAfterTurns: 16, startTension: 35 },
    3: { minTurns: 4, advanceTension: 100, relaxAfterTurns: 99, forceAfterTurns: 99, startTension: 60 },
  },
  minTotalTurnsToEnd: 25,
  softTurnLimit: 40,
  forceEndTurn: 45,
  hardTurnLimit: 50,
  tensionPerTurn: 3,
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
}

/** Tension the per-turn rise adds at the start of story turn `turn` (integer; see PacingRules.tensionPerTurn). */
export function tensionRise(rate: number, turn: number): number {
  return Math.floor(turn * rate) - Math.floor((turn - 1) * rate)
}

/**
 * Every rule that depends on how long an adventure is meant to be (M13). `long` is what new
 * adventures get; `legacy` is the M7–M12 rule set, kept for saves created before M13 (their
 * `pacingProfile` defaults to it), so an old save finishes on the schedule it started with and
 * owes no places, fights or trader.
 */
export interface Rules {
  profile: PacingProfile
  pacing: PacingRules
  debt: DebtRules
  stall: StallRules
  growth: GrowthRules
  /** null: no places rule. */
  rooms: RoomRules | null
  /** null: no fights owed. */
  encounters: EncounterRules | null
  /** null: no trader owed. */
  trader: TraderRules | null
}

export const RULES: Record<PacingProfile, Rules> = {
  long: { profile: 'long', pacing: PACING, debt: DEBT, stall: STALL, growth: GROWTH, rooms: ROOMS, encounters: ENCOUNTERS, trader: TRADER },
  legacy: { profile: 'legacy', pacing: LEGACY_PACING, debt: LEGACY_DEBT, stall: LEGACY_STALL, growth: LEGACY_GROWTH, rooms: null, encounters: null, trader: null },
}

/** The rule set an adventure plays by (hand-built adventures without the field count as legacy). */
export function rulesFor(adv: Partial<Pick<Adventure, 'pacingProfile'>>): Rules {
  return RULES[adv.pacingProfile ?? 'legacy']
}
