import { describe, expect, it } from 'vitest'
import { LEGACY_PACING, PACING, forceEnding, getPacing, runTurn, shouldForceEnding, startTurn, tensionBand, tensionRise, type RawToolCall, type World } from '../index'
import { OPTS, apply, legacyWorld, newWorld, patch, types, withPlaces } from './fixtures'

const at = (w: World, fields: Partial<World['adventure']>) => patch(w, (x) => Object.assign(x.adventure, fields))

describe('tension and acts', () => {
  it('startTurn increments the turn and adds tension', () => {
    const r = startTurn(newWorld(), OPTS)
    expect(r.world.adventure.turn).toBe(1)
    expect(r.world.adventure.tension).toBe(PACING.acts[1].startTension + tensionRise(PACING.tensionPerTurn, 1))
    expect(types(r)).toEqual(['turn_started', 'tension_changed'])
  })

  it('M13: the per-turn rise may be fractional; it alternates so the total stays exact', () => {
    expect([1, 2, 3, 4, 5, 6].map((t) => tensionRise(1.5, t))).toEqual([1, 2, 1, 2, 1, 2])
    expect([1, 2, 3].map((t) => tensionRise(3, t))).toEqual([3, 3, 3])
    // Over an act's minimum the long pacing climbs as much as the old pacing did over its (half as long) minimum.
    const climb = (rate: number, turns: number) => Array.from({ length: turns }, (_, i) => tensionRise(rate, i + 1)).reduce((a, b) => a + b, 0)
    expect(climb(PACING.tensionPerTurn, PACING.acts[1].minTurns)).toBe(climb(LEGACY_PACING.tensionPerTurn, LEGACY_PACING.acts[1].minTurns))
  })

  it('rejects advance_act too early, accepts it with tension or after enough turns', () => {
    const w = withPlaces(newWorld(), 5)
    const min = PACING.acts[1].minTurns
    expect(apply(w, { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'too_early' })
    expect(apply(at(w, { turn: min, tension: 20 }), { name: 'advance_act', args: { reason: 'x' } }).rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining('tension') })
    const r = apply(at(w, { turn: min, tension: 40 }), { name: 'advance_act', args: { reason: 'found the tower' } })
    expect(r.rejections).toEqual([])
    expect(r.world.adventure).toMatchObject({ act: 2, actStartedTurn: min, tension: PACING.acts[2].startTension })
    // M12: a new act changes no numbers (no max-health gain, no heal); growth is earned in the story.
    expect(r.world.adventure.player.stats).toEqual(w.adventure.player.stats)
    expect(r.events.find((e) => e.type === 'act_advanced')).toMatchObject({ maxHpGain: 0 })
    expect(r.events.some((e) => e.type === 'player_changed')).toBe(false)
    expect(apply(at(w, { turn: PACING.acts[1].relaxAfterTurns, tension: 0 }), { name: 'advance_act', args: { reason: 'x' } }).rejections).toEqual([])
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
    const min3 = PACING.acts[3].minTurns
    const total = PACING.minTotalTurnsToEnd
    expect(apply(w, end).rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining('act 3') })
    expect(apply(at(w, { act: 3, turn: total, actStartedTurn: total - min3 + 1 }), end).rejections[0]).toMatchObject({ code: 'too_early' })
    expect(apply(at(w, { act: 3, turn: total - 1, actStartedTurn: 20 }), end).rejections[0]).toMatchObject({ reason: expect.stringContaining(String(total)) })
    const r = apply(at(w, { act: 3, turn: total + 1, actStartedTurn: total - min3 }), end)
    expect(r.rejections).toEqual([])
    expect(r.world.adventure).toMatchObject({ status: 'ended', ending: { outcome: 'victory', turn: total + 1 } })
    // hard limit: allowed in any act
    expect(apply(at(w, { turn: PACING.hardTurnLimit }), end).rejections).toEqual([])
  })

  it('reports pacing directives for prompts', () => {
    const w = newWorld()
    expect(getPacing(w.adventure)).toMatchObject({ directive: 'establish', canAdvanceAct: false, canEnd: false, forcedAdvanceIn: PACING.acts[1].forceAfterTurns })
    expect(getPacing(at(w, { turn: PACING.acts[1].minTurns + 1 }).adventure).directive).toBe('develop')
    expect(getPacing(at(w, { act: 2 }).adventure).directive).toBe('escalate')
    expect(getPacing(at(w, { act: 3, turn: 40, actStartedTurn: 39 }).adventure).directive).toBe('climax')
    expect(getPacing(at(w, { act: 3, turn: 60, actStartedTurn: 40 }).adventure).directive).toBe('resolve')
    expect(getPacing(at(w, { act: 3, turn: PACING.softTurnLimit + 1, actStartedTurn: 40 }).adventure).directive).toBe('resolve_now')
  })

  it('a story that always tries to advance ends in the new window; a passive one is forced along', () => {
    const play = (eager: boolean) => {
      let w = newWorld('pacing')
      for (let n = 0; n < 120 && w.adventure.status === 'active'; n++) {
        const adv = w.adventure
        let calls: RawToolCall[]
        if (adv.combat) {
          // Engine-staged fights (M13): both fight back (the player's own combat buttons).
          const foe = adv.combat.enemyIds.find((id) => w.characters[id]?.status === 'active')
          calls = foe ? [{ name: 'attack', args: { attackerId: 'player', targetId: foe } }] : []
        } else if (eager) {
          // Travels every turn (create a place behind an unexplored way and go there), then pushes.
          const room = w.rooms[adv.currentRoomId]!
          const exit = room.exits.find((e) => !e.targetRoomId && !e.locked)
          calls = [
            ...(exit
              ? [
                  { name: 'create_room', args: { fromExitId: exit.id, name: `Place ${n}`, description: 'Somewhere new.', backgroundPrompt: 'a new place', exits: [{ id: 'onward', label: 'On' }, { id: 'side', label: 'Aside' }] } },
                  { name: 'move', args: { exitId: exit.id } },
                ]
              : []),
            { name: 'adjust_tension', args: { delta: 10, reason: 'stakes rise' } },
            { name: 'advance_act', args: { reason: 'goal reached' } },
            { name: 'end_adventure', args: { outcome: 'victory', summary: 'done' } },
          ]
        } else {
          calls = getPacing(adv).directive === 'resolve_now' ? [{ name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'done' } }] : []
        }
        w = runTurn(w, calls, OPTS).world
      }
      return w
    }
    const eager = play(true).adventure
    expect(eager.status).toBe('ended')
    expect(eager.ending?.outcome).not.toBe('defeat')
    expect(eager.turn).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(eager.turn).toBeLessThanOrEqual(PACING.minTotalTurnsToEnd + 5)
    const passive = play(false)
    expect(passive.adventure.status).toBe('ended')
    expect(passive.adventure.act).toBe(3)
    // directive is read before the turn starts, so the ending lands one turn after the soft limit
    expect(passive.adventure.turn).toBe(PACING.softTurnLimit + 1)
  })

  it('reports phase, tension band and the wrap-up countdown (M7)', () => {
    const w = newWorld()
    expect(getPacing(w.adventure)).toMatchObject({ phase: 'setup', tensionBand: 'calm', wrapUp: false, forcedEndIn: null })
    expect(getPacing(at(w, { act: 2, tension: 40 }).adventure)).toMatchObject({ phase: 'escalation', tensionBand: 'uneasy' })
    expect(getPacing(at(w, { act: 3, turn: 40, actStartedTurn: 39, tension: 60 }).adventure)).toMatchObject({ phase: 'climax', tensionBand: 'tense' })
    const late = PACING.softTurnLimit + 1
    expect(getPacing(at(w, { act: 3, turn: late, actStartedTurn: 40, tension: 90 }).adventure)).toMatchObject({
      phase: 'resolution',
      tensionBand: 'dire',
      wrapUp: true,
      forcedEndIn: PACING.forceEndTurn - late,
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

describe('old saves keep the pacing they started with (M13)', () => {
  it('a save without a pacing profile plays by the M7-M12 numbers', () => {
    const w = legacyWorld()
    expect(getPacing(w.adventure)).toMatchObject({ forcedAdvanceIn: LEGACY_PACING.acts[1].forceAfterTurns, placesNeeded: 0 })
    expect(startTurn(w, OPTS).world.adventure.tension).toBe(LEGACY_PACING.acts[1].startTension + LEGACY_PACING.tensionPerTurn)
    // No places rule: the act moves on at the old minimum with enough tension.
    expect(apply(at(w, { turn: LEGACY_PACING.acts[1].minTurns, tension: 40 }), { name: 'advance_act', args: { reason: 'x' } }).rejections).toEqual([])
    expect(apply(at(w, { act: 3, turn: LEGACY_PACING.minTotalTurnsToEnd, actStartedTurn: 18 }), { name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'done' } }).rejections).toEqual([])
    expect(shouldForceEnding(at(w, { act: 3, turn: LEGACY_PACING.forceEndTurn }).adventure)).toBe(true)
  })

  it('a passive legacy story is forced along and closed on the old schedule, with no fights or trader staged', () => {
    let w = legacyWorld('legacy-play')
    const events: string[] = []
    for (let n = 0; n < 60 && w.adventure.status === 'active'; n++) {
      const calls = getPacing(w.adventure).directive === 'resolve_now' ? [{ name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'done' } }] : []
      const r = runTurn(w, calls, OPTS)
      events.push(...r.events.map((e) => e.type))
      w = r.world
    }
    expect(w.adventure).toMatchObject({ status: 'ended', act: 3, turn: LEGACY_PACING.softTurnLimit + 1 })
    expect(events).not.toContain('story_placed')
    expect(events).not.toContain('combat_started')
  })
})
