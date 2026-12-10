import { DEBT, ENCOUNTERS, TRADER, encounterDebt, encounterFoeStats, traderDebt, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { MockGemini, type TextRequest } from '../gemini'
import { FOE_JSON_SCHEMA, TRADER_JSON_SCHEMA, parseFoeReply, parseTraderReply, writeOwedCast } from './cast'
import { demoFoe, demoTextHandler, demoTrader } from './demoStoryteller'
import { TAGS, runStoryTurn } from './pipeline'

/**
 * M17: no preset enemies or traders. An overdue fight with nobody hostile around, or the overdue
 * trader, is written by a dedicated storyteller call; an unusable answer leaves the debt owed.
 */

const at = (w: World, fields: Partial<World['adventure']>): World => ({ ...w, adventure: { ...w.adventure, ...fields } })
const traderDue = (w: World) => at(w, { turn: TRADER.dueTurns[1]! + DEBT.graceTurns - 1 })
/** Act 1's fights as if the story had staged them, so only the trader is owed. */
const fought = (w: World) => at(w, { encounters: ENCOUNTERS.dueTurns[1].map(() => ({ turn: 1, act: 1 as const, by: 'story' as const })) })
const fightDue = (w: World) => at(w, { turn: ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns - 1 })
/** No trader owed (as if one had been met). */
const noTrader = (w: World) => at(w, { act: 3 as const })

/** A mock whose orchestrator does nothing and whose cast calls get `cast` (or the demo's). */
function mock(cast?: (req: TextRequest, n: number) => string | Error) {
  return new MockGemini().setTextHandler((req, n) => {
    if (req.tag === TAGS.orchestrate) return MockGemini.textReply('')
    if (cast && (req.tag === TAGS.castFoe || req.tag === TAGS.castTrader)) {
      const r = cast(req, n)
      if (r instanceof Error) throw r
      return MockGemini.textReply(r)
    }
    return demoTextHandler(req)
  })
}
const castCalls = (m: MockGemini) => m.calls.text.filter((r) => r.tag === TAGS.castFoe || r.tag === TAGS.castTrader)

describe('the owed-character call (M17)', () => {
  it('sends a flat schema: no bounds the provider would strip', () => {
    for (const schema of [FOE_JSON_SCHEMA, TRADER_JSON_SCHEMA]) {
      const text = JSON.stringify(schema)
      for (const k of ['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'pattern']) expect(text).not.toContain(`"${k}"`)
    }
  })

  it('an overdue trader: one call, then the storyteller\'s trader is set up, with wares within the act', async () => {
    const m = mock()
    const world = traderDue(fought(demoWorld('fantasy', 'cast-trader')))
    const r = await runStoryTurn(m, { world, input: 'look around', recent: [], orientation: 'portrait' })
    const calls = castCalls(m)
    expect(calls.map((c) => c.tag)).toEqual([TAGS.castTrader])
    expect(calls[0]!.responseJsonSchema).toBe(TRADER_JSON_SCHEMA)
    const placed = r.resolution.events.find((e) => e.type === 'story_placed')
    expect(placed).toMatchObject({ what: 'trader', summary: 'Merchant Tamsin has set out wares here, ready to buy and sell.' })
    const trader = Object.values(r.resolution.world.characters).find((c) => c.role === 'merchant')!
    expect(trader).toMatchObject({ name: 'Merchant Tamsin', hostile: false })
    expect(trader.inventory.map((i) => i.name)).toEqual(['Herbal Salve', 'Hooded Lantern', 'Skinning Knife', 'Padded Gloves'])
    // M22: the worn ware keeps its slot and its bonus, inside the act's wear budget.
    expect(trader.inventory.find((i) => i.name === 'Padded Gloves')).toMatchObject({ class: 'armor', wear: { slot: 'hands', armor: 1 }, attributes: { armor: 0 } })
    expect(traderDebt(r.resolution.world)).toBeNull()
    expect(JSON.stringify(r.resolution.events)).not.toMatch(/pedlar/i)
  })

  it('an overdue fight with nobody hostile here: the storyteller\'s foe of the asked kind attacks, capped to the act', async () => {
    const m = mock((req) => {
      expect(JSON.stringify(req.messages[0])).toContain('Create the enemy (ambush).')
      return JSON.stringify({ ...demoFoe('Create the enemy (ambush).'), maxHp: 40, damageDice: 3, damageSides: 12 })
    })
    const world = fightDue(noTrader(demoWorld('fantasy', 'cast-foe')))
    const r = await runStoryTurn(m, { world, input: 'look around', recent: [], orientation: 'portrait' })
    expect(castCalls(m).map((c) => c.tag)).toEqual([TAGS.castFoe])
    const placed = r.resolution.events.find((e) => e.type === 'story_placed')
    expect(placed).toMatchObject({ what: 'encounter', summary: 'Ditch Cutthroat attacks without warning!' })
    const foe = r.resolution.world.characters[(placed as { characterId: string }).characterId]!
    expect(foe.stats.maxHp).toBeLessThanOrEqual(encounterFoeStats(3).maxHp)
    expect(foe.stats.damage).toMatchObject({ count: 1, sides: 4 })
    expect(r.resolution.world.adventure.encounters.at(-1)).toMatchObject({ by: 'engine' })
  })

  it('a bad first answer is retried once with the reason; two bad answers stage nothing and the debt stays owed', async () => {
    const retried = mock((_req, n) => (n === 0 ? '{"name": 3}' : JSON.stringify(demoTrader(''))))
    const world = traderDue(fought(demoWorld('fantasy', 'cast-retry')))
    const ok = await runStoryTurn(retried, { world, input: 'look around', recent: [], orientation: 'portrait' })
    const calls = castCalls(retried)
    expect(calls).toHaveLength(2)
    expect(JSON.stringify(calls[1]!.messages.at(-1))).toContain('could not be used')
    expect(traderDebt(ok.resolution.world)).toBeNull()

    const broken = mock(() => 'not json at all')
    const r = await runStoryTurn(broken, { world, input: 'look around', recent: [], orientation: 'portrait' })
    expect(castCalls(broken)).toHaveLength(2)
    expect(r.resolution.events.some((e) => e.type === 'story_placed' || e.type === 'character_spawned')).toBe(false)
    expect(traderDebt(r.resolution.world)).not.toBeNull()
    expect(r.narration.length).toBeGreaterThan(0) // the turn still plays
    // A failing call (network, quota) is not retried; the next turn asks again.
    const down = mock(() => new Error('503'))
    const next = await runStoryTurn(down, { world: r.resolution.world, input: 'wait', recent: [], orientation: 'portrait' })
    expect(castCalls(down)).toHaveLength(1)
    expect(traderDebt(next.resolution.world)).not.toBeNull()
    // And once the storyteller answers, the trader arrives.
    const later = await runStoryTurn(mock(), { world: next.resolution.world, input: 'wait', recent: [], orientation: 'portrait' })
    expect(traderDebt(later.resolution.world)).toBeNull()
  })

  it('a hurt player is not ambushed and no call is made; nor when a hostile is already here or nothing is owed', async () => {
    const hurt = fightDue(noTrader(demoWorld('fantasy', 'cast-hurt')))
    const w = { ...hurt, adventure: { ...hurt.adventure, player: { ...hurt.adventure.player, stats: { ...hurt.adventure.player.stats, hp: 1 } } } }
    const m = mock()
    const r = await runStoryTurn(m, { world: w, input: 'look around', recent: [], orientation: 'portrait' })
    expect(castCalls(m)).toHaveLength(0)
    expect(encounterDebt(r.resolution.world.adventure)).toMatchObject({ index: 0 })
    const quiet = mock()
    await runStoryTurn(quiet, { world: noTrader(demoWorld('fantasy', 'cast-quiet')), input: 'look around', recent: [], orientation: 'portrait' })
    expect(castCalls(quiet)).toHaveLength(0)
  })

  it('refuses a name already in the story, and answers that are not characters', async () => {
    const world = demoWorld('fantasy', 'cast-names')
    const named = { ...world, characters: { c1: { name: 'Ditch Cutthroat' } } } as unknown as World
    expect(parseFoeReply(JSON.stringify(demoFoe('')), named)).toMatchObject({ ok: false, error: expect.stringContaining('already in the story') })
    expect(parseTraderReply(JSON.stringify({ ...demoTrader(''), wares: [] }), world).ok).toBe(false)
    expect(parseFoeReply('```json\n' + JSON.stringify(demoFoe('')) + '\n```', world).ok).toBe(true)
    // An unknown tag on a ware is dropped, not fatal.
    const t = parseTraderReply(JSON.stringify({ ...demoTrader(''), wares: [{ ...(demoTrader('').wares as Record<string, unknown>[])[0], tags: ['healing', 'Shiny Thing'] }] }), world)
    expect(t.ok && t.value.inventory?.[0]?.tags).toEqual(['healing'])
  })

  it('stays inside its time: no call when too little budget is left', async () => {
    const m = mock()
    expect(await writeOwedCast(m, demoWorld(), { kind: 'trader', act: 1, roomId: 'x' }, [], 500)).toBeNull()
    expect(castCalls(m)).toHaveLength(0)
  })
})
