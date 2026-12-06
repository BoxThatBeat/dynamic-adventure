import { PACING } from './balance'
import type { Adventure } from './state'

export type PacingDirective = 'establish' | 'develop' | 'escalate' | 'climax' | 'resolve' | 'resolve_now'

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
}

export function turnsInAct(adv: Pick<Adventure, 'turn' | 'actStartedTurn'>): number {
  return adv.turn - adv.actStartedTurn
}

export function checkAdvanceAct(adv: Adventure): { ok: true } | { ok: false; reason: string } {
  if (adv.act === 3) return { ok: false, reason: 'already in the final act; use end_adventure' }
  const p = PACING.acts[adv.act]
  const inAct = turnsInAct(adv)
  if (inAct < p.minTurns) {
    return { ok: false, reason: `act ${adv.act} needs at least ${p.minTurns} turns (${inAct} so far)` }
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

export function getPacing(adv: Adventure): PacingInfo {
  const advance = checkAdvanceAct(adv)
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
  }
}
