import { ENCOUNTERS, LEGACY_PACING, PACING, ROOMS, getPacing, type ResolvedEvent, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld, fightWithButtons } from '../../test/fixtures'
import { MockGemini } from '../gemini'
import { demoTextHandler } from './demoStoryteller'
import { TAGS, runStoryTurn } from './pipeline'

/**
 * M13: whole long adventures through the real turn pipeline with the demo storyteller (the
 * emulator's), measured: turns, distinct places, fights, the trader, pictures asked for. The player
 * answers fights with the free combat buttons, as in the game. Nothing may strand the story.
 */

interface Run {
  world: World
  events: ResolvedEvent[]
  turns: number
  rooms: number
  /** Distinct rooms the player stood in (the first room included). */
  visited: number
  fights: { story: number; engine: number }
  pictures: Record<string, number>
}

/** A player who looks around, walks on, talks, searches, trades and pushes the story, in turn. */
const MIXED = ['look around', 'go onward', 'hello there', 'search the area', 'onward', 'go side-door', 'trade', 'finish']

/**
 * `rest`: between turns the player is back to full health (as if they rested or drank a potion off
 * screen), so the engine's fights, which wait while the player is hurt, all fit.
 */
async function play(world: World, inputs: readonly string[], mock: MockGemini, { maxTurns = 120, rest = false } = {}): Promise<Run> {
  const events: ResolvedEvent[] = []
  const start = world.adventure.currentRoomId
  for (let i = 0; i < maxTurns && world.adventure.status === 'active'; i++) {
    world = fightWithButtons(world)
    if (world.adventure.status !== 'active') break
    if (rest) world = { ...world, adventure: { ...world.adventure, player: { ...world.adventure.player, stats: { ...world.adventure.player.stats, hp: world.adventure.player.stats.maxHp } } } }
    const r = await runStoryTurn(mock, { world, input: inputs[i % inputs.length]!, recent: [], orientation: 'portrait' })
    events.push(...r.resolution.events)
    world = r.resolution.world
  }
  // New pictures: one per distinct request (no other adventure shares the cache here).
  const pictures: Record<string, number> = {}
  const seen = new Set<string>()
  for (const e of events) {
    if (e.type !== 'image_requested') continue
    const key = `${e.request.kind}|${e.request.target.orientation ?? ''}|${e.request.prompt}`
    if (seen.has(key)) continue
    seen.add(key)
    pictures[e.request.kind] = (pictures[e.request.kind] ?? 0) + 1
  }
  const enc = world.adventure.encounters ?? []
  return {
    world,
    events,
    turns: world.adventure.turn,
    rooms: Object.keys(world.rooms).length,
    visited: new Set([start, ...events.flatMap((e) => (e.type === 'moved' ? [e.toRoomId] : []))]).size,
    fights: { story: enc.filter((e) => e.by === 'story').length, engine: enc.filter((e) => e.by === 'engine').length },
    pictures,
  }
}

const demo = () => new MockGemini().setTextHandler(demoTextHandler)
/** A storyteller that never calls a tool (the engine must carry everything). */
const passive = () =>
  new MockGemini().setTextHandler((req) => (req.tag === TAGS.orchestrate ? MockGemini.textReply('') : demoTextHandler(req)))

const asLegacy = (w: World): World => {
  const { pacingProfile: _p, encounters: _e, firstVisits: _f, ...adv } = w.adventure
  return { ...w, adventure: { ...adv, pacingProfile: 'legacy', encounters: [], firstVisits: [] } }
}

describe('a long adventure (M13)', () => {
  it('a mixed player with the demo storyteller: 50-80 turns, far more places than the old pacing, fights and a trader, a real ending', async () => {
    const long = await play(demoWorld('fantasy', 'long-mixed'), MIXED, demo())
    const old = await play(asLegacy(demoWorld('fantasy', 'long-mixed')), MIXED, demo())
    console.info('M13 long playthrough', JSON.stringify({ long: { turns: long.turns, rooms: long.rooms, visited: long.visited, fights: long.fights, pictures: long.pictures, ending: long.world.adventure.ending?.outcome }, legacy: { turns: old.turns, rooms: old.rooms, visited: old.visited, fights: old.fights, pictures: old.pictures, ending: old.world.adventure.ending?.outcome } }))

    expect(long.world.adventure.status).toBe('ended')
    expect(long.world.adventure.ending?.outcome).not.toBe('defeat')
    expect(long.turns).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(long.turns).toBeLessThanOrEqual(PACING.softTurnLimit)
    // Places: at least the places rule's worth in acts 1 and 2 plus act 3's, and (for this player,
    // who walks on two inputs in eight) well over half again the old pacing's (measured: 12 vs 7).
    expect(long.visited).toBeGreaterThanOrEqual(ROOMS.minPerAct[1] + ROOMS.minPerAct[2] + 1)
    expect(long.visited).toBeGreaterThanOrEqual(Math.ceil(1.6 * old.visited))
    // Fights in every act (by the story or, overdue, by the engine; an engine fight waits while the
    // player is hurt, and this player never rests), and someone trades.
    for (const act of [1, 2, 3] as const) expect(long.world.adventure.encounters.filter((e) => e.act === act).length).toBeGreaterThan(0)
    const owed = ENCOUNTERS.dueTurns[1].length + ENCOUNTERS.dueTurns[2].length + ENCOUNTERS.dueTurns[3].length
    expect(long.fights.story + long.fights.engine).toBeGreaterThanOrEqual(owed - 2)
    expect(Object.values(long.world.characters).some((c) => c.role === 'merchant')).toBe(true)
    // The old pacing still plays its old length, with nothing staged.
    expect(old.world.adventure.status).toBe('ended')
    expect(old.turns).toBeGreaterThanOrEqual(LEGACY_PACING.minTotalTurnsToEnd)
    expect(old.turns).toBeLessThanOrEqual(LEGACY_PACING.forceEndTurn)
    expect(old.events.some((e) => e.type === 'story_placed')).toBe(false)
  })

  it('a player who only pushes on ("finish" every turn) reaches at least twice the places of the old pacing', async () => {
    const long = await play(demoWorld('fantasy', 'long-eager'), ['finish'], demo())
    const old = await play(asLegacy(demoWorld('fantasy', 'long-eager')), ['finish'], demo())
    console.info('M13 eager playthrough', JSON.stringify({ long: { turns: long.turns, visited: long.visited, fights: long.fights }, legacy: { turns: old.turns, visited: old.visited } }))
    expect(long.world.adventure).toMatchObject({ status: 'ended', ending: { outcome: 'victory' } })
    expect(long.turns).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(long.visited).toBeGreaterThanOrEqual(2 * old.visited)
  })

  it('a storyteller that does nothing is never stranded: the engine stages the fights and the trader, forces the acts and closes the story', async () => {
    const run = await play(demoWorld('fantasy', 'long-passive'), ['look around', 'wait', 'listen'], passive(), { rest: true })
    const adv = run.world.adventure
    console.info('M13 passive playthrough', JSON.stringify({ turns: run.turns, rooms: run.rooms, fights: run.fights, pictures: run.pictures, ending: adv.ending?.outcome }))
    expect(adv).toMatchObject({ status: 'ended', act: 3, ending: { outcome: 'bittersweet', turn: PACING.forceEndTurn } })
    const placed = run.events.flatMap((e) => (e.type === 'story_placed' ? [e.what] : []))
    expect(placed).toContain('trader')
    // A rested player meets every fight the acts owe (act 3's only if it falls before the wrap-up).
    expect(run.fights.engine).toBeGreaterThanOrEqual(ENCOUNTERS.dueTurns[1].length + ENCOUNTERS.dueTurns[2].length)
    expect(placed.filter((w) => w === 'encounter')).toHaveLength(run.fights.engine)
    expect(adv.player.deaths).toBeLessThan(3)
  })

  it('a player who never leaves the first room is offered a way on, and the places rule never blocks a forced act', async () => {
    // The storyteller makes a room only when asked and the player never asks: places stay short.
    const run = await play(demoWorld('fantasy', 'long-homebody'), ['look around', 'rest a while'], demo())
    const ways = run.events.filter((e) => e.type === 'story_placed' && e.what === 'way')
    expect(ways.length).toBeGreaterThan(0)
    expect(run.world.adventure.status).toBe('ended')
    expect(getPacing(run.world.adventure, run.world).placesNeeded).toBe(0)
  })
})
