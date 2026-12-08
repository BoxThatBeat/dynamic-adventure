import { describe, expect, it } from 'vitest'
import { PACING, forceEnding, getPacing, runTurn, shouldForceEnding, startTurn, tensionBand, type World } from '../index'
import { OPTS, apply, newWorld, patch, types } from './fixtures'

const at = (w: World, fields: Partial<World['adventure']>) => patch(w, (x) => Object.assign(x.adventure, fields))

describe('tension and acts', () => {
  it('startTurn increments the turn and adds tension', () => {
    const r = startTurn(newWorld(), OPTS)
    expect(r.world.adventure.turn).toBe(1)
    expect(r.world.adventure.tension).toBe(PACING.acts[1].startTension + PACING.tensionPerTurn)
    expect(types(r)).toEqual(['turn_started', 'tension_changed'])
  })

  it('rejects advance_act too early, accepts it with tension or after enough turns', () => {
    const w = newWorld()
    expect(apply(w, { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'too_early' })
    expect(apply(at(w, { turn: 7, tension: 20 }), { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining('tension') })
    const r = apply(at(w, { turn: 7, tension: 40 }), { name: 'advance_act', args: { reason: 'found the tower' } })
    expect(r.rejections).toEqual([])
    expect(r.world.adventure).toMatchObject({ act: 2, actStartedTurn: 7, tension: PACING.acts[2].startTension })
    // M12: a new act changes no numbers (no max-health gain, no heal); growth is earned in the story.
    expect(r.world.adventure.player.stats).toEqual(w.adventure.player.stats)
    expect(r.events.find((e) => e.type === 'act_advanced')).toMatchObject({ maxHpGain: 0 })
    expect(r.events.some((e) => e.type === 'player_changed')).toBe(false)
    expect(apply(at(w, { turn: 10, tension: 0 }), { name: 'advance_act', args: { reason: 'x' } }).rejections).toEqual([])
    expect(apply(at(w, { act: 3 }), { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })

  it('forces the next act when one runs too long', () => {
    const w = at(newWorld(), { turn: PACING.acts[1].forceAfterTurns - 1 })
    const r = startTurn(w, OPTS)
    expect(r.world.adventure.act).toBe(2)
    expect(r.events.find((e) => e.type === 'act_advanced')).toMatchObject({ forced: true })
    expect(r.world.adventure.player.stats).toEqual(w.adventure.player.stats)
  })

  it('rejects a premature ending and accepts one in act 3 after enough turns', () => {
    const end = { name: 'end_adventure', args: { outcome: 'victory', summary: 'The bell rings.' } }
    const w = newWorld()
    expect(apply(w, end).rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining('act 3') })
    expect(apply(at(w, { act: 3, turn: 20, actStartedTurn: 18 }), end).rejections[0]).toMatchObject({ code: 'too_early' })
    expect(apply(at(w, { act: 3, turn: 22, actStartedTurn: 15 }), end).rejections[0]).toMatchObject({ reason: expect.stringContaining('25') })
    const r = apply(at(w, { act: 3, turn: 26, actStartedTurn: 18 }), end)
    expect(r.rejections).toEqual([])
    expect(r.world.adventure).toMatchObject({ status: 'ended', ending: { outcome: 'victory', turn: 26 } })
    // hard limit: allowed in any act
    expect(apply(at(w, { turn: PACING.hardTurnLimit }), end).rejections).toEqual([])
  })

  it('reports pacing directives for prompts', () => {
    const w = newWorld()
    expect(getPacing(w.adventure)).toMatchObject({ directive: 'establish', canAdvanceAct: false, canEnd: false, forcedAdvanceIn: 13 })
    expect(getPacing(at(w, { turn: 8 }).adventure).directive).toBe('develop')
    expect(getPacing(at(w, { act: 2 }).adventure).directive).toBe('escalate')
    expect(getPacing(at(w, { act: 3, turn: 20, actStartedTurn: 19 }).adventure).directive).toBe('climax')
    expect(getPacing(at(w, { act: 3, turn: 30, actStartedTurn: 20 }).adventure).directive).toBe('resolve')
    expect(getPacing(at(w, { act: 3, turn: 41, actStartedTurn: 20 }).adventure).directive).toBe('resolve_now')
  })

  it('a story that always tries to advance ends within 25-40 turns; a passive one is forced along', () => {
    const play = (eager: boolean) => {
      let w = newWorld('pacing')
      for (let n = 0; n < 60 && w.adventure.status === 'active'; n++) {
        const calls = eager
          ? [
              { name: 'adjust_tension', args: { delta: 10, reason: 'stakes rise' } },
              { name: 'advance_act', args: { reason: 'goal reached' } },
              { name: 'end_adventure', args: { outcome: 'victory', summary: 'done' } },
            ]
          : getPacing(w.adventure).directive === 'resolve_now'
            ? [{ name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'done' } }]
            : []
        w = runTurn(w, calls, OPTS).world
      }
      return w.adventure
    }
    const eager = play(true)
    expect(eager.status).toBe('ended')
    expect(eager.turn).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(eager.turn).toBeLessThanOrEqual(30)
    const passive = play(false)
    expect(passive.status).toBe('ended')
    expect(passive.act).toBe(3)
    // directive is read before the turn starts, so the ending lands one turn after the soft limit
    expect(passive.turn).toBe(PACING.softTurnLimit + 1)
  })

  it('reports phase, tension band and the wrap-up countdown (M7)', () => {
    const w = newWorld()
    expect(getPacing(w.adventure)).toMatchObject({ phase: 'setup', tensionBand: 'calm', wrapUp: false, forcedEndIn: null })
    expect(getPacing(at(w, { act: 2, tension: 40 }).adventure)).toMatchObject({ phase: 'escalation', tensionBand: 'uneasy' })
    expect(getPacing(at(w, { act: 3, turn: 20, actStartedTurn: 19, tension: 60 }).adventure)).toMatchObject({ phase: 'climax', tensionBand: 'tense' })
    expect(getPacing(at(w, { act: 3, turn: 41, actStartedTurn: 20, tension: 90 }).adventure)).toMatchObject({
      phase: 'resolution',
      tensionBand: 'dire',
      wrapUp: true,
      forcedEndIn: PACING.forceEndTurn - 41,
    })
    expect([0, 29, 30, 54, 55, 79, 80, 100].map(tensionBand)).toEqual(['calm', 'calm', 'uneasy', 'uneasy', 'tense', 'tense', 'dire', 'dire'])
  })

  it('forces a bittersweet ending at the force-end turn, waiting for a fight until the hard limit', () => {
    const w = newWorld()
    expect(shouldForceEnding(at(w, { act: 3, turn: PACING.forceEndTurn - 1 }).adventure)).toBe(false)
    expect(shouldForceEnding(at(w, { act: 3, turn: PACING.forceEndTurn }).adventure)).toBe(true)
    const fight = { roomId: w.adventure.currentRoomId, round: 1, order: [], turnIndex: 0, enemyIds: [], playerDefending: false, startedTurn: 1 }
    expect(shouldForceEnding(at(w, { act: 3, turn: PACING.forceEndTurn, combat: fight }).adventure)).toBe(false)
    expect(shouldForceEnding(at(w, { act: 3, turn: PACING.hardTurnLimit, combat: fight }).adventure)).toBe(true)
    const r = forceEnding(at(w, { act: 3, turn: PACING.forceEndTurn }), OPTS)
    expect(r.rejections).toEqual([])
    expect(r.world.adventure).toMatchObject({ status: 'ended', combat: null, ending: { outcome: 'bittersweet', turn: PACING.forceEndTurn } })
    expect(r.world.adventure.ending!.summary).toContain(w.adventure.outline.acts[2]!.goal.toLowerCase().replace(/[.!?]+$/, ''))
    expect(types(r)).toEqual(['adventure_ended'])
    expect(forceEnding(r.world, OPTS).rejections[0]).toMatchObject({ code: 'adventure_over' })
  })
})
