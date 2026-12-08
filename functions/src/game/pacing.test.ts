import { PACING, type ResolvedEvent, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld, fightWithButtons, placesShort, travel } from '../../test/fixtures'
import { MockGemini, type MockTextReply, type TextRequest } from '../gemini'
import { demoTextHandler } from './demoStoryteller'
import { TAGS, runStoryTurn } from './pipeline'

/**
 * M7: whole playthroughs through the real turn pipeline (orchestrator context → engine guards →
 * narrator), with storytellers of different temperaments. The story must reach an ending inside
 * the intended window whatever the storyteller does, and premature endings stay rejected.
 * M13: the window is the long one (50-80 turns), and the engine stages fights when the storyteller
 * does not: the player answers them with the free combat buttons (no story turn), as in the game.
 */

type Orchestrate = (context: string, req: TextRequest) => MockTextReply

const contextOf = (req: TextRequest) => {
  const part = req.messages[0]?.parts[0]
  return part && 'text' in part ? part.text : ''
}

/** A mock whose orchestrator is `decide` on the first round of each turn; narration echoes a marker. */
function storyteller(decide: Orchestrate): MockGemini {
  return new MockGemini().setTextHandler((req) => {
    if (req.tag === TAGS.orchestrate) return req.messages.length > 1 ? MockGemini.textReply('') : decide(contextOf(req), req)
    if (req.tag === TAGS.narrate) return MockGemini.textReply(contextOf(req).includes('THIS IS THE FINAL TURN') ? 'EPILOGUE' : 'A turn passes.')
    return demoTextHandler(req)
  })
}

const INPUTS = ['look around', 'go north', 'hello there', 'search the room', 'rest a while', 'onward']

interface Played {
  world: World
  contexts: string[]
  events: ResolvedEvent[][]
  narrations: string[]
  narratorRequests: TextRequest[]
  forced: boolean
}

async function play(mock: MockGemini, maxTurns = 110, { objectives = true } = {}): Promise<Played> {
  let world = demoWorld('fantasy', 'pacing-sim')
  // Without objectives (an M10 save): only the pacing guards decide (M11 adds the quest gates).
  if (!objectives) world.adventure.objectives = []
  const out: Played = { world, contexts: [], events: [], narrations: [], narratorRequests: [], forced: false }
  for (let i = 0; i < maxTurns && world.adventure.status === 'active'; i++) {
    world = fightWithButtons(world)
    const before = mock.calls.text.length
    const r = await runStoryTurn(mock, { world, input: INPUTS[i % INPUTS.length]!, recent: [], orientation: 'portrait' })
    const calls = mock.calls.text.slice(before)
    out.contexts.push(contextOf(calls.find((c) => c.tag === TAGS.orchestrate)!))
    out.narratorRequests.push(calls.find((c) => c.tag === TAGS.narrate)!)
    out.events.push(r.resolution.events)
    out.narrations.push(r.narration)
    out.forced ||= r.forcedEnding
    world = r.resolution.world
  }
  out.world = world
  return out
}

const call = (name: string, args: Record<string, unknown>) => MockGemini.toolCalls([{ name, args }])
const allowed = (ctx: string, what: 'advance_act' | 'end_adventure') => ctx.includes(`${what}: allowed`)
const turnsInAct = (ctx: string) => Number(/, (\d+) turns in/.exec(ctx)?.[1] ?? 0)

describe('pacing through the turn pipeline (M7)', () => {
  it(`a storyteller that follows the guidance ends the story between turn ${PACING.minTotalTurnsToEnd} and ${PACING.softTurnLimit}`, async () => {
    // Takes its time: travels every few turns while the act needs places, advances an act only a few
    // turns after it may, and lets the climax run once the ending is allowed, building tension when
    // the guidance says to.
    let rooms = 0
    const played = await play(
      storyteller((ctx) => {
        if (allowed(ctx, 'end_adventure') && turnsInAct(ctx) >= 14) return call('end_adventure', { outcome: 'victory', summary: 'The lantern burns again.' })
        if (allowed(ctx, 'advance_act') && turnsInAct(ctx) >= 17) return call('advance_act', { reason: 'goal reached' })
        const go = placesShort(ctx) && turnsInAct(ctx) % 3 === 0 ? travel(ctx, `Place ${++rooms}`) : null
        if (go) return go
        if (/Guidance: Act 2, escalation/.test(ctx)) return call('adjust_tension', { delta: 5, reason: 'the stakes rise' })
        return MockGemini.textReply('')
      }),
      110,
      // This storyteller ignores the quest: with the main quest's gates it could never win (see
      // 'a storyteller that ignores the main quest' below).
      { objectives: false },
    )
    const adv = played.world.adventure
    expect(adv).toMatchObject({ status: 'ended', act: 3, ending: { outcome: 'victory' } })
    expect(adv.turn).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(adv.turn).toBeLessThanOrEqual(PACING.softTurnLimit)
    expect(played.forced).toBe(false)
    // Each act's phase reached the storyteller, and act 3 came with a plan tied to the outline.
    expect(played.contexts.some((c) => c.includes('Act 1 of 3 (set-up)'))).toBe(true)
    expect(played.contexts.some((c) => c.includes('Act 2 of 3 (escalation)'))).toBe(true)
    expect(played.contexts.some((c) => c.includes('Act 3 of 3 (climax)'))).toBe(true)
    const last = played.contexts.at(-1)!
    expect(last).toContain('Act 3 of 3 (climax and resolution)')
    expect(last).toContain('Final act plan:')
    expect(last).toContain(`Earlier acts: 1 "${adv.outline.acts[0]!.title}"`)
    expect(last).toMatch(/To end: call end_adventure .*Outcomes: victory = /)
    // The last turn's narration is an epilogue, with a longer budget.
    expect(played.narrations.at(-1)).toBe('EPILOGUE')
    const narr = played.narratorRequests.at(-1)!
    expect(narr.maxOutputTokens).toBe(900)
    expect(contextOf(narr)).toMatch(/THIS IS THE FINAL TURN.*victory/)
    expect(contextOf(narr)).toContain(`The final goal was: ${adv.outline.acts[2]!.goal}`)
  })

  it('a storyteller that never moves the story on is carried through forced acts and closed at the force-end turn', async () => {
    const played = await play(storyteller(() => MockGemini.textReply('')))
    const adv = played.world.adventure
    expect(adv).toMatchObject({ status: 'ended', act: 3, ending: { outcome: 'bittersweet' } })
    expect(adv.turn).toBe(PACING.forceEndTurn)
    expect(played.forced).toBe(true)
    // Both act changes were forced and announced to the storyteller in that turn's context.
    const forcedAt = played.events.flatMap((evs, i) => evs.filter((e) => e.type === 'act_advanced' && e.forced).map(() => i + 1))
    expect(forcedAt).toEqual([PACING.acts[1].forceAfterTurns, PACING.acts[1].forceAfterTurns + PACING.acts[2].forceAfterTurns])
    for (const t of forcedAt) expect(played.contexts[t - 1]).toContain('THE ACT CHANGED THIS TURN')
    // The wrap-up warning runs from the soft limit to the end, counting down.
    expect(played.contexts[PACING.softTurnLimit - 2]).not.toContain('WRAP-UP')
    expect(played.contexts[PACING.softTurnLimit - 1]).toContain(`WRAP-UP (from turn ${PACING.softTurnLimit})`)
    expect(played.contexts[PACING.softTurnLimit - 1]).toContain(`in ${PACING.forceEndTurn - PACING.softTurnLimit} turns`)
    expect(played.contexts.at(-1)).toContain('at the end of this turn')
    // The epilogue brief says the story ran out of time.
    expect(contextOf(played.narratorRequests.at(-1)!)).toContain('ran out of time')
    expect(adv.ending!.summary).toContain(adv.outline.acts[2]!.goal.toLowerCase().replace(/[.!?]+$/, ''))
  })

  it('premature end_adventure calls are rejected every turn until the guards allow them', async () => {
    const rejections: string[] = []
    const mock = storyteller(() => call('end_adventure', { outcome: 'tragedy', summary: 'All is lost.' }))
    const played = await play(mock)
    // Function responses for the rejected calls reach the storyteller with a reason (one message
    // list per turn: the recorded requests of a turn share it).
    for (const messages of new Set(mock.calls.text.map((r) => r.messages))) {
      for (const p of messages.at(-1)?.parts ?? []) {
        if ('functionResponse' in p && p.functionResponse.response.status === 'rejected') rejections.push(String(p.functionResponse.response.reason))
      }
    }
    const adv = played.world.adventure
    expect(adv).toMatchObject({ status: 'ended', act: 3, ending: { outcome: 'tragedy' } })
    // Acts were forced along (this storyteller never advances), so act 3 starts at the second forced
    // change and needs its minimum turns.
    expect(adv.turn).toBe(PACING.acts[1].forceAfterTurns + PACING.acts[2].forceAfterTurns + PACING.acts[3].minTurns)
    expect(adv.turn).toBeLessThanOrEqual(PACING.softTurnLimit)
    expect(rejections.length).toBe(adv.turn - 1)
    expect(rejections[0]).toMatch(/act 1; endings happen in act 3/)
    expect(rejections.at(-1)).toMatch(new RegExp(`act 3 needs at least ${PACING.acts[3].minTurns} turns`))
  })

  it('an eager storyteller (the demo "onward" / "finish" path) ends at the earliest allowed turn', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world = demoWorld('fantasy', 'pacing-eager')
    let n = 0
    while (world.adventure.status === 'active' && n < 110) {
      world = (await runStoryTurn(mock, { world, input: 'finish', recent: [], orientation: 'portrait' })).resolution.world
      n++
    }
    expect(world.adventure).toMatchObject({ status: 'ended', ending: { outcome: 'victory' } })
    expect(world.adventure.turn).toBe(PACING.minTotalTurnsToEnd)
  })

  it('M11: a storyteller that ignores the main quest is never stranded: debts are placed, victory is refused, the story still ends', async () => {
    const mock = storyteller((ctx) => {
      if (allowed(ctx, 'end_adventure')) return call('end_adventure', { outcome: 'victory', summary: 'The lantern burns again.' })
      if (allowed(ctx, 'advance_act')) return call('advance_act', { reason: 'goal reached' })
      return MockGemini.textReply('')
    })
    const played = await play(mock)
    const adv = played.world.adventure
    expect(adv.status).toBe('ended')
    expect(adv.turn).toBeLessThanOrEqual(PACING.forceEndTurn)
    // The quest's gates held the acts until they were forced; the engine put the missing things in.
    const placed = played.events.flat().filter((e) => e.type === 'objective_updated' && e.change === 'placed')
    expect(placed.length).toBeGreaterThan(0)
    expect(played.contexts.some((c) => c.includes('- DEBT item "Old Map"'))).toBe(true)
    expect(played.contexts.some((c) => /OVERDUE: introduce it now/.test(c))).toBe(true)
    // No victory without the main quest.
    expect(adv.ending?.outcome).not.toBe('victory')
  })
})
