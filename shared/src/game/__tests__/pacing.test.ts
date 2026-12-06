import { describe, expect, it } from 'vitest'
import { PACING, getPacing, runTurn, startTurn, type World } from '../index'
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
    expect(r.world.adventure.player.stats).toMatchObject({ maxHp: 24, hp: 24 })
    expect(apply(at(w, { turn: 10, tension: 0 }), { name: 'advance_act', args: { reason: 'x' } }).rejections).toEqual([])
    expect(apply(at(w, { act: 3 }), { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })

  it('forces the next act when one runs too long', () => {
    const w = at(newWorld(), { turn: PACING.acts[1].forceAfterTurns - 1 })
    const r = startTurn(w, OPTS)
    expect(r.world.adventure.act).toBe(2)
    expect(r.events.find((e) => e.type === 'act_advanced')).toMatchObject({ forced: true })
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
})
