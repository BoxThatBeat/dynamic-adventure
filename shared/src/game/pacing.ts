import { MAX_ROOMS, rulesFor } from './balance'
import { milestoneBlock } from './objectives'
import type { Adventure, World } from './state'

export type PacingDirective = 'establish' | 'develop' | 'escalate' | 'climax' | 'resolve' | 'resolve_now'

/** Where the three-act story stands (M7): act 1 sets up, act 2 escalates, act 3 is the climax, then the resolution. */
export type StoryPhase = 'setup' | 'escalation' | 'climax' | 'resolution'

/** Tension in words (prompts and the player's progress cue never show the raw number to the player). */
export type TensionBand = 'calm' | 'uneasy' | 'tense' | 'dire'

/** Lower bounds (inclusive) of each tension band. */
export const TENSION_BANDS: readonly { band: TensionBand; from: number }[] = [
  { band: 'dire', from: 80 },
  { band: 'tense', from: 55 },
  { band: 'uneasy', from: 30 },
  { band: 'calm', from: 0 },
]

export function tensionBand(tension: number): TensionBand {
  return TENSION_BANDS.find((b) => tension >= b.from)?.band ?? 'calm'
}

/** Act 1–3 → phase; act 3 becomes 'resolution' once the ending is allowed. */
export function storyPhase(act: 1 | 2 | 3, canEnd: boolean): StoryPhase {
  return act === 1 ? 'setup' : act === 2 ? 'escalation' : canEnd ? 'resolution' : 'climax'
}

export interface PacingInfo {
  act: 1 | 2 | 3
  turn: number
  turnsInAct: number
  tension: number
  canAdvanceAct: boolean
  advanceBlockedReason: string | null
  canEnd: boolean
  endBlockedReason: string | null
  /** Turns until startTurn forces the next act (null in act 3). */
  forcedAdvanceIn: number | null
  /** One-word steer for the orchestrator prompt. */
  directive: PacingDirective
  phase: StoryPhase
  tensionBand: TensionBand
  /** From PACING.softTurnLimit: the storyteller must wrap up now. */
  wrapUp: boolean
  /** Turns left before the pipeline closes the story itself (only shown during the wrap-up). */
  forcedEndIn: number | null
  /** M13: places first reached in this act, and how many advance_act needs (0: no rule). */
  placesThisAct: number
  placesNeeded: number
}

export function turnsInAct(adv: Pick<Adventure, 'turn' | 'actStartedTurn'>): number {
  return adv.turn - adv.actStartedTurn
}

/** M13: rooms the player first entered during the current act (act 1 includes the starting room). */
export function placesThisAct(adv: Pick<Adventure, 'act' | 'firstVisits'>): number {
  return (adv.firstVisits ?? []).filter((v) => v.act === adv.act).length
}

/**
 * M13: how many places the current act needs before advance_act (0: no rule — old saves, act 3,
 * or a world already at MAX_ROOMS, where nothing new can be made; `roomCount` comes from the world).
 */
export function placesNeeded(adv: Pick<Adventure, 'act' | 'pacingProfile'>, roomCount = 0): number {
  const rooms = rulesFor(adv).rooms
  if (!rooms || roomCount >= MAX_ROOMS) return 0
  return rooms.minPerAct[adv.act]
}

/** `world` (optional) lets the places rule lapse when the world is full. */
export function checkAdvanceAct(adv: Adventure, world?: Pick<World, 'rooms'>): { ok: true } | { ok: false; reason: string } {
  if (adv.act === 3) return { ok: false, reason: 'already in the final act; use end_adventure' }
  // M11: the main quest's milestone for this act comes first (saves without objectives: no gate).
  const quest = milestoneBlock(adv)
  if (quest) return { ok: false, reason: quest }
  const p = rulesFor(adv).pacing.acts[adv.act]
  const inAct = turnsInAct(adv)
  if (inAct < p.minTurns) {
    return { ok: false, reason: `act ${adv.act} needs at least ${p.minTurns} turns (${inAct} so far)` }
  }
  // M13: the story must travel; the act moves on once enough new places were reached in it.
  const needed = placesNeeded(adv, world ? Object.keys(world.rooms).length : 0)
  const reached = placesThisAct(adv)
  if (reached < needed) {
    return { ok: false, reason: `the player has reached ${reached} of at least ${needed} places in act ${adv.act}; open the way to somewhere new first` }
  }
  if (adv.tension < p.advanceTension && inAct < p.relaxAfterTurns) {
    return {
      ok: false,
      reason: `tension ${adv.tension} is below ${p.advanceTension}; build more pressure or wait until turn ${p.relaxAfterTurns} of the act`,
    }
  }
  return { ok: true }
}

export function checkEnd(adv: Adventure): { ok: true } | { ok: false; reason: string } {
  const PACING = rulesFor(adv).pacing
  if (adv.turn >= PACING.hardTurnLimit) return { ok: true }
  if (adv.act !== 3) return { ok: false, reason: `the story is in act ${adv.act}; endings happen in act 3` }
  const inAct = turnsInAct(adv)
  if (inAct < PACING.acts[3].minTurns) {
    return { ok: false, reason: `act 3 needs at least ${PACING.acts[3].minTurns} turns (${inAct} so far)` }
  }
  if (adv.turn < PACING.minTotalTurnsToEnd) {
    return { ok: false, reason: `too early: ${adv.turn} of at least ${PACING.minTotalTurnsToEnd} turns` }
  }
  return { ok: true }
}

export function getPacing(adv: Adventure, world?: Pick<World, 'rooms'>): PacingInfo {
  const PACING = rulesFor(adv).pacing
  const advance = checkAdvanceAct(adv, world)
  const end = checkEnd(adv)
  const inAct = turnsInAct(adv)
  let directive: PacingDirective
  if (adv.turn >= PACING.softTurnLimit) directive = 'resolve_now'
  else if (adv.act === 3) directive = end.ok ? 'resolve' : 'climax'
  else if (adv.act === 2) directive = 'escalate'
  else directive = inAct < PACING.acts[1].minTurns ? 'establish' : 'develop'
  return {
    act: adv.act,
    turn: adv.turn,
    turnsInAct: inAct,
    tension: adv.tension,
    canAdvanceAct: advance.ok,
    advanceBlockedReason: advance.ok ? null : advance.reason,
    canEnd: end.ok,
    endBlockedReason: end.ok ? null : end.reason,
    forcedAdvanceIn: adv.act === 3 ? null : Math.max(0, PACING.acts[adv.act].forceAfterTurns - inAct),
    directive,
    phase: storyPhase(adv.act, end.ok),
    tensionBand: tensionBand(adv.tension),
    wrapUp: adv.turn >= PACING.softTurnLimit,
    forcedEndIn: adv.turn >= PACING.softTurnLimit ? Math.max(0, PACING.forceEndTurn - adv.turn) : null,
    placesThisAct: placesThisAct(adv),
    placesNeeded: placesNeeded(adv, world ? Object.keys(world.rooms).length : 0),
  }
}

/**
 * M7 safety net, checked by the turn pipeline after the storyteller's calls: a story still
 * running at PACING.forceEndTurn is closed (not during a fight, unless the hard limit is reached).
 */
export function shouldForceEnding(adv: Pick<Adventure, 'status' | 'turn' | 'combat' | 'pacingProfile'>): boolean {
  const PACING = rulesFor(adv).pacing
  if (adv.status !== 'active' || adv.turn < PACING.forceEndTurn) return false
  return !adv.combat || adv.turn >= PACING.hardTurnLimit
}
