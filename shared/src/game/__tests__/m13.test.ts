import { describe, expect, it } from 'vitest'
import {
  AdventureSchema,
  DEBT,
  ENCOUNTERS,
  ACT_BUDGETS,
  HOTSPOT_BANDS,
  HOTSPOT_GAP,
  HOTSPOT_MIN_SIZE,
  HOTSPOT_SIDE_MARGIN,
  MAX_DEATHS,
  MAX_ENCOUNTER_LOG,
  MAX_ROOMS,
  PACING,
  ROOMS,
  TRADER,
  applyPlayerAction,
  arrangeHotspots,
  createAdventure,
  encounterDebt,
  encounterFoeStats,
  getPacing,
  placesNeeded,
  placesThisAct,
  buyPrice,
  sellPrice,
  startTurn,
  storyDebts,
  traderDebt,
  type Act,
  type OwedCast,
  type Rect,
  type World,
} from '../index'
import { OPTS, SETUP, apply, eventOf, eventsOf, itemId, newWorld, ok, patch, spawn, withPlaces } from './fixtures'

/**
 * M13: longer adventures. Places per act gate advance_act; fights and a trader are story debts the
 * engine stages itself when the storyteller does not; hotspots are laid out so none overlap.
 */

const at = (w: World, fields: Partial<World['adventure']>) => patch(w, (x) => Object.assign(x.adventure, fields))
const advance = { name: 'advance_act', args: { reason: 'onward' } }
/** The act's fights as if the story had staged them (so no encounter debt gets in the way). */
const fought = (w: World, n = ENCOUNTERS.dueTurns[w.adventure.act as Act].length) =>
  patch(w, (x) => void (x.adventure.encounters = Array.from({ length: n }, () => ({ turn: 1, act: x.adventure.act, by: 'story' as const }))))
const MERCHANT = { name: 'Old Peddler', role: 'merchant', hostile: false, species: 'human', personality: 'shrewd', goal: 'sell' }
/** M17: what the storyteller's dedicated call writes for an overdue fight / trader (already validated). */
const FOE: NonNullable<OwedCast['foe']> = {
  name: 'Mire Stalker',
  description: 'A long-limbed thing of reeds and mud that rises from the ditch.',
  spritePrompt: 'a long-limbed creature of reeds and mud, dripping, full figure',
  role: 'enemy',
  hostile: true,
  species: 'bog spirit',
  personality: 'patient, cruel',
  goal: 'drag trespassers into the mire',
  voiceStyle: 'wet gurgling whisper',
  // Far beyond an owed fight: the engine caps it.
  stats: { maxHp: 99, might: 9, agility: 9, wits: 9, armor: 9, damage: { count: 4, sides: 12, bonus: 5 } },
}
const TRADER_CAST: NonNullable<OwedCast['trader']> = {
  name: 'Hesper the Ferrywife',
  description: 'A ferrywoman who trades from the deck of her flat-bottomed boat.',
  spritePrompt: 'a weathered ferrywoman with a long pole and a satchel of goods, full figure',
  role: 'merchant',
  hostile: false,
  species: 'human',
  personality: 'dry, fair',
  goal: 'trade for a fair price',
  voiceStyle: 'low steady woman',
  stats: { maxHp: 30, might: 5, agility: 0, wits: 0, armor: 0, damage: { count: 3, sides: 12 } },
  inventory: [
    { name: 'Reed Salve', description: 'Cools burns and cuts.', class: 'consumable', tags: ['healing'], spritePrompt: 'a small pot of green reed salve', heal: 99, singleUse: true, value: 6 },
    { name: 'River Lantern', description: 'Burns on fish oil.', class: 'tool', tags: ['light_source'], spritePrompt: 'a small tin lantern', value: 999 },
    { name: 'Boathook', description: 'Long and barbed.', class: 'weapon', tags: ['sharp', 'metal'], spritePrompt: 'an iron boathook', damage: { count: 4, sides: 12 }, attackBonus: 9, value: 14 },
  ],
}

describe('places per act gate advance_act', () => {
  it('needs ROOMS.minPerAct new places in acts 1 and 2, none in act 3', () => {
    const w = at(newWorld(), { turn: PACING.acts[1].minTurns, tension: 50 })
    // The first room counts as reached in act 1.
    expect(placesThisAct(w.adventure)).toBe(1)
    const r = apply(withPlaces(w, ROOMS.minPerAct[1] - 1), advance)
    expect(r.rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining(`${ROOMS.minPerAct[1] - 1} of at least ${ROOMS.minPerAct[1]} places`) })
    const moved = ok(withPlaces(w, ROOMS.minPerAct[1]), advance).world
    expect(moved.adventure.act).toBe(2)
    expect(placesThisAct(moved.adventure)).toBe(0)
    expect(placesNeeded(at(moved, { act: 3 }).adventure)).toBe(0)
    expect(getPacing(w.adventure)).toMatchObject({ placesThisAct: 1, placesNeeded: ROOMS.minPerAct[1] })
  })

  it('lapses when the world is full of rooms, so it can never strand the story', () => {
    const w = at(newWorld(), { turn: PACING.acts[1].minTurns, tension: 50 })
    const full = patch(w, (x) => {
      const proto = x.rooms[x.adventure.currentRoomId]!
      for (let i = Object.keys(x.rooms).length; i < MAX_ROOMS; i++) x.rooms[`room-${500 + i}-filler`] = { ...proto, id: `room-${500 + i}-filler` }
    })
    expect(placesNeeded(full.adventure, Object.keys(full.rooms).length)).toBe(0)
    expect(apply(full, advance).rejections).toEqual([])
  })

  it('records first visits only: a return trip is not a new place', () => {
    let w = ok(newWorld(), [
      { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Lane', description: 'A lane.', backgroundPrompt: 'lane', exits: [] } },
      { name: 'move', args: { exitId: 'north' } },
    ]).world
    expect(placesThisAct(w.adventure)).toBe(2)
    const back = w.rooms[w.adventure.currentRoomId]!.exits.find((e) => e.targetRoomId)!
    w = ok(w, { name: 'move', args: { exitId: back.id } }).world
    w = ok(w, { name: 'move', args: { exitId: 'north' } }).world
    expect(w.adventure.firstVisits.map((v) => v.turn)).toEqual([0, 0])
    expect(placesThisAct(w.adventure)).toBe(2)
  })

  it('opens a way onward when the player has found nothing new for a while and no unexplored way is left', () => {
    const shut = patch(newWorld(), (x) => {
      const room = x.rooms[x.adventure.currentRoomId]!
      room.exits = room.exits.map((e) => ({ ...e, targetRoomId: e.locked ? null : 'room-99-x' }))
    })
    const early = startTurn(at(shut, { turn: ROOMS.openWayAfter - 2 }), OPTS)
    expect(early.events.some((e) => e.type === 'story_placed')).toBe(false)
    const r = startTurn(at(shut, { turn: ROOMS.openWayAfter - 1 }), OPTS)
    const placed = eventOf(r.events, 'story_placed')
    expect(placed).toMatchObject({ what: 'way', exitId: 'onward' })
    expect(r.world.rooms[r.world.adventure.currentRoomId]!.exits.find((e) => e.id === 'onward')).toMatchObject({ targetRoomId: null, locked: false })
    // Once a way is open, nothing more is added.
    expect(startTurn(r.world, OPTS).events.some((e) => e.type === 'story_placed' && e.what === 'way')).toBe(false)
    // A room with an unexplored way gets nothing.
    expect(startTurn(at(newWorld(), { turn: 20 }), OPTS).events.some((e) => e.type === 'story_placed' && e.what === 'way')).toBe(false)
  })
})

describe('fights are owed per act (encounter debts)', () => {
  it('lists the next owed fight with a due turn from the act start', () => {
    const w = newWorld()
    expect(encounterDebt(w.adventure)).toEqual({ kind: 'encounter', dueTurn: ENCOUNTERS.dueTurns[1][0], placeTurn: ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns, index: 0, of: ENCOUNTERS.dueTurns[1].length })
    expect(encounterDebt(fought(w, 1).adventure)).toMatchObject({ index: 1, dueTurn: ENCOUNTERS.dueTurns[1][1] })
    expect(encounterDebt(fought(w).adventure)).toBeNull()
    expect(encounterDebt(at(w, { act: 2, actStartedTurn: 20 }).adventure)).toMatchObject({ dueTurn: 20 + ENCOUNTERS.dueTurns[2][0]!, of: ENCOUNTERS.dueTurns[2].length })
  })

  it('a fight the story starts pays the debt', () => {
    const { world, id } = spawn(newWorld())
    const r = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } })
    expect(r.world.adventure.encounters).toEqual([{ turn: 0, act: 1, by: 'story' }])
    expect(encounterDebt(r.world.adventure)).toMatchObject({ index: 1 })
  })

  it('M17: overdue with nobody hostile here, the engine asks for a foe and stages nothing until the storyteller wrote one', () => {
    const due = ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns
    expect(startTurn(at(newWorld(), { turn: due - 2 }), OPTS).castWanted).toBeNull()
    const world = at(newWorld(), { turn: due - 1 })
    const asked = startTurn(world, OPTS)
    expect(asked.castWanted).toEqual({ kind: 'foe', encounter: 'ambush', act: 1, roomId: world.adventure.currentRoomId, index: 0, of: ENCOUNTERS.dueTurns[1].length })
    expect(eventsOf(asked.events, 'story_placed')).toEqual([])
    expect(eventsOf(asked.events, 'character_spawned')).toEqual([]) // never a stock foe
    expect(asked.world.adventure.combat).toBeNull()
    expect(encounterDebt(asked.world.adventure)).toMatchObject({ index: 0 }) // still owed
  })

  it('M17: with the storyteller\'s foe, the engine stages it, capped to the owed-fight size, and records the fight', () => {
    const due = ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns
    const r = startTurn(at(newWorld(), { turn: due - 1 }), { ...OPTS, cast: { foe: FOE } })
    expect(r.castWanted).toBeNull()
    const placed = eventOf(r.events, 'story_placed')
    const foe = r.world.characters[placed.characterId!]!
    expect(placed).toMatchObject({ what: 'encounter', summary: 'Mire Stalker attacks without warning!' })
    const cap = encounterFoeStats(1)
    expect(foe).toMatchObject({ name: 'Mire Stalker', hostile: true, role: 'enemy', attributes: { goal: FOE.goal, species: 'bog spirit' } })
    expect(foe.stats).toMatchObject({ maxHp: cap.maxHp, hp: cap.maxHp, might: cap.might, armor: cap.armor, damage: { count: 1, sides: 4, bonus: 0 } })
    expect(r.world.adventure.combat?.enemyIds).toEqual([foe.id])
    expect(r.world.adventure.encounters).toEqual([{ turn: due, act: 1, by: 'engine' }])
    expect(eventsOf(r.events, 'image_requested').some((e) => e.request.kind === 'sprite' && e.request.prompt === FOE.spritePrompt)).toBe(true)
    // Bookkeeping, not the storyteller's call.
    expect(r.outcomes[0]!.status).toBe('accepted')
    // A weaker proposal stays weaker.
    const weak = startTurn(at(newWorld(), { turn: due - 1 }), { ...OPTS, cast: { foe: { ...FOE, stats: { maxHp: 2, might: -1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 2 } } } } })
    expect(weak.world.characters[eventOf(weak.events, 'story_placed').characterId!]!.stats).toMatchObject({ maxHp: 2, might: -1, damage: { sides: 2 } })
  })

  it('a threat already present is the one who attacks (no storyteller call needed)', () => {
    const { world, id } = spawn(newWorld())
    const r = startTurn(at(world, { turn: ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns - 1 }), OPTS)
    expect(eventOf(r.events, 'story_placed')).toMatchObject({ what: 'encounter', characterId: id })
    expect(eventsOf(r.events, 'character_spawned')).toEqual([])
    expect(r.castWanted).toBeNull()
  })

  it('waits while the player is hurt or on their last life, or where a hostile character a quest needs stands', () => {
    const turn = ENCOUNTERS.dueTurns[1][0]! + DEBT.graceTurns - 1
    const hurt = patch(newWorld(), (x) => void (x.adventure.player.stats.hp = Math.floor(x.adventure.player.stats.maxHp / 2) - 1))
    const r = startTurn(at(hurt, { turn }), { ...OPTS, cast: { foe: FOE } })
    expect(r.world.adventure.combat).toBeNull()
    expect(r.castWanted).toBeNull() // and no storyteller call is asked for
    expect(encounterDebt(r.world.adventure)).toMatchObject({ index: 0 })
    const lastLife = patch(newWorld(), (x) => void (x.adventure.player.deaths = MAX_DEATHS - 1))
    expect(startTurn(at(lastLife, { turn }), { ...OPTS, cast: { foe: FOE } }).world.adventure.combat).toBeNull()
    expect(startTurn(at(lastLife, { turn }), OPTS).castWanted).toBeNull()
    const late = at(newWorld(), { turn: PACING.softTurnLimit, actStartedTurn: PACING.softTurnLimit - turn })
    expect(startTurn(late, OPTS).castWanted).toBeNull()

    // A side quest needs the (hostile) ferryman won over: no engine fight here, it would pull him in.
    const { world, id } = spawn(newWorld(), { name: 'Grim Ferryman' })
    const quest = ok(world, {
      name: 'propose_objective',
      args: { title: 'Win the ferryman over', description: 'Earn the ferryman’s trust.', steps: [{ type: 'trust_at_least', character: id, level: 'friendly' }] },
    }).world
    const q = startTurn(at(quest, { turn }), { ...OPTS, cast: { foe: FOE } })
    expect(q.world.adventure.combat).toBeNull()
    expect(q.castWanted).toBeNull()
    expect(q.world.characters[id]!.status).toBe('active')
  })

  it('stays winnable: a starting player beats each act’s engine foe nearly always, rarely losing a life', () => {
    let wins = 0
    let deaths = 0
    const N = 60
    for (const act of [1, 2, 3] as const) {
      for (let i = 0; i < N; i++) {
        const { world, id } = spawn(at(newWorld(`fight-${act}-${i}`), { act, actStartedTurn: 0 }), { name: 'Engine Foe', stats: encounterFoeStats(act) })
        let w = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
        let died = false
        for (let n = 0; n < 40 && w.adventure.combat; n++) {
          const r = applyPlayerAction(w, { kind: 'combat_attack', targetId: id, itemId: itemId(w, 'Short Sword') }, OPTS)
          if (r.events.some((e) => e.type === 'player_died')) died = true
          w = r.world
        }
        if (died) deaths++
        else if (w.characters[id]!.status !== 'active') wins++
      }
    }
    expect(wins / (3 * N)).toBeGreaterThanOrEqual(0.95)
    expect(deaths / (3 * N)).toBeLessThanOrEqual(0.05)
  })

  it('the encounter log stays within its schema cap', () => {
    const w = patch(newWorld(), (x) => void (x.adventure.encounters = Array.from({ length: MAX_ENCOUNTER_LOG }, () => ({ turn: 0, act: 2, by: 'story' as const }))))
    const { world, id } = spawn(w)
    const r = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } })
    expect(r.world.adventure.encounters).toHaveLength(MAX_ENCOUNTER_LOG)
    expect(AdventureSchema.parse(r.world.adventure).encounters.at(-1)).toMatchObject({ act: 1 })
  })
})

describe('a trader in every adventure (trader debt)', () => {
  it('is owed in acts 1 and 2 until someone buys and sells', () => {
    const w = newWorld()
    expect(traderDebt(w)).toEqual({ kind: 'trader', dueTurn: TRADER.dueTurns[1], placeTurn: TRADER.dueTurns[1]! + DEBT.graceTurns })
    expect(traderDebt(at(w, { act: 3 }))).toBeNull()
    expect(traderDebt(spawn(w, MERCHANT).world)).toBeNull()
    // A hostile merchant does not count.
    expect(traderDebt(spawn(w, { ...MERCHANT, hostile: true }).world)).not.toBeNull()
    expect(storyDebts(w).map((d) => d.kind)).toEqual(['trader', 'encounter'])
  })

  it('M17: overdue, the engine asks for a trader; the storyteller\'s one is set up here, wares within the act, and trade shows the gold changes', () => {
    const due = TRADER.dueTurns[1]! + DEBT.graceTurns
    const before = fought(at(newWorld(), { turn: due - 1 }))
    const asked = startTurn(before, OPTS)
    expect(asked.castWanted).toEqual({ kind: 'trader', act: 1, roomId: before.adventure.currentRoomId })
    expect(eventsOf(asked.events, 'character_spawned')).toEqual([]) // never a stock trader
    expect(traderDebt(asked.world)).not.toBeNull()

    const r = startTurn(before, { ...OPTS, cast: { trader: TRADER_CAST } })
    expect(r.castWanted).toBeNull()
    const placed = eventOf(r.events, 'story_placed')
    expect(placed).toMatchObject({ what: 'trader', summary: 'Hesper the Ferrywife has set out wares here, ready to buy and sell.' })
    expect(placed.summary).not.toMatch(/pedlar/i)
    const trader = r.world.characters[placed.characterId!]!
    expect(trader).toMatchObject({ role: 'merchant', hostile: false, trust: 10, stats: { maxHp: 8 } })
    expect(trader.inventory.map((i) => i.name)).toEqual(['Reed Salve', 'River Lantern', 'Boathook'])
    const b = ACT_BUDGETS[1].item
    for (const it of trader.inventory) expect(it.attributes.value).toBeLessThanOrEqual(b.valueMax)
    expect(trader.inventory[0]!.attributes.heal).toBeLessThanOrEqual(b.healMax)
    expect(trader.inventory[2]!.attributes.attackBonus).toBeLessThanOrEqual(b.attackBonusMax)
    expect(traderDebt(r.world)).toBeNull()

    // M21: bought and sold in the trade panel (code), at balance.ts prices. Both are announced (M12 notices).
    const w = patch(r.world, (x) => void (x.adventure.player.gold = 20))
    const salve = trader.inventory[0]!
    const bought = applyPlayerAction(w, { kind: 'buy', traderId: trader.id, itemId: salve.id }, OPTS)
    expect(bought.rejections).toEqual([])
    const cost = buyPrice(salve.attributes.value, trader.trust)
    expect(cost).toBeGreaterThan(0)
    expect(eventOf(bought.events, 'player_changed')).toMatchObject({ stat: 'gold', kind: 'trade', delta: -cost, cause: `bought ${salve.name} from ${trader.name}` })
    expect(bought.world.adventure.player.gold).toBe(20 - cost)
    const back = sellPrice(salve.attributes.value, trader.trust)
    const sold = applyPlayerAction(bought.world, { kind: 'sell', traderId: trader.id, itemId: salve.id }, OPTS)
    // Worth nothing to the trader: refused (no 0-gold sale); otherwise paid in gold.
    expect(back > 0 ? eventOf(sold.events, 'player_changed') : sold.rejections[0]).toMatchObject(back > 0 ? { stat: 'gold', delta: back, kind: 'trade' } : { code: 'not_allowed' })
    expect(back).toBeLessThan(cost)
  })

  it('a fight and the trader are never both staged on one turn; quest things still come first', () => {
    // Both overdue at once: one now, the other next turn.
    const both = Math.max(TRADER.dueTurns[1]!, ENCOUNTERS.dueTurns[1][0]!) + DEBT.graceTurns
    const world = at(newWorld(), { turn: both - 1 })
    // One storyteller call per turn: the trader is asked for first.
    expect(startTurn(world, OPTS).castWanted).toMatchObject({ kind: 'trader' })
    const r = startTurn(world, { ...OPTS, cast: { trader: TRADER_CAST } })
    expect(eventsOf(r.events, 'story_placed')).toHaveLength(1)
    expect(r.castWanted).toBeNull()
    expect(eventsOf(startTurn(world, { ...OPTS, cast: { trader: TRADER_CAST, foe: FOE } }).events, 'story_placed')).toHaveLength(1)
  })
})

describe('old saves (M13)', () => {
  it('parse without the new fields as the old pacing, with nothing owed', () => {
    const w = newWorld()
    const { pacingProfile: _p, encounters: _e, firstVisits: _f, ...old } = w.adventure
    const adv = AdventureSchema.parse(old)
    expect(adv).toMatchObject({ pacingProfile: 'legacy', encounters: [], firstVisits: [] })
    const world = { ...w, adventure: adv }
    expect(storyDebts(world)).toEqual([])
    expect(placesNeeded(adv)).toBe(0)
  })

  it('new adventures use the long pacing and count the first room', () => {
    const w = createAdventure(SETUP, { ownerUid: 'u', preset: 'noir', premise: '', artStyle: 'x', seed: 's', nowMs: 0, orientation: 'portrait' }).world
    expect(w.adventure).toMatchObject({ pacingProfile: 'long', tension: PACING.acts[1].startTension, firstVisits: [{ roomId: w.adventure.currentRoomId, turn: 0, act: 1 }] })
  })
})

describe('hotspot layout (M13: 3-5 per room)', () => {
  const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-9 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-9

  for (const orientation of ['portrait', 'landscape'] as const) {
    it(`never overlaps, stays in the tappable band and keeps a tappable size (${orientation})`, () => {
      const band = HOTSPOT_BANDS[orientation]
      const cases: Rect[][] = [
        // All five piled on one spot, as a model guessing blind might.
        Array.from({ length: 5 }, () => ({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 })),
        // Tiny, huge and out of bounds.
        [
          { x: 0.1, y: 0.3, w: 0.01, h: 0.01 },
          { x: -0.5, y: 0, w: 2, h: 2 },
          { x: 0.9, y: 0.95, w: 0.3, h: 0.3 },
          { x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
          { x: 0.52, y: 0.52, w: 0.1, h: 0.1 },
        ],
      ]
      for (const rects of cases) {
        const out = arrangeHotspots(rects, orientation)
        expect(out).toHaveLength(rects.length)
        for (const r of out) {
          expect(r.w).toBeGreaterThanOrEqual(HOTSPOT_MIN_SIZE[orientation].w - 1e-9)
          expect(r.h).toBeGreaterThanOrEqual(HOTSPOT_MIN_SIZE[orientation].h - 1e-9)
          expect(r.x).toBeGreaterThanOrEqual(HOTSPOT_SIDE_MARGIN[orientation] - 1e-9)
          expect(r.x + r.w).toBeLessThanOrEqual(1 - HOTSPOT_SIDE_MARGIN[orientation] + 1e-9)
          expect(r.y).toBeGreaterThanOrEqual(band.top - 1e-9)
          expect(r.y + r.h).toBeLessThanOrEqual(band.bottom + 1e-9)
        }
        for (let i = 0; i < out.length; i++) {
          for (let j = i + 1; j < out.length; j++) {
            // HOTSPOT_GAP apart (less a rounding hair).
            const g = HOTSPOT_GAP - 0.002
            const grown = { x: out[i]!.x - g, y: out[i]!.y - g, w: out[i]!.w + 2 * g, h: out[i]!.h + 2 * g }
            expect(overlap(grown, out[j]!), `${orientation} #${i} and #${j}`).toBe(false)
          }
        }
      }
    })
  }

  it('keeps well-spread proposals where they were', () => {
    const spread = [
      { x: 0.1, y: 0.3, w: 0.12, h: 0.12 },
      { x: 0.78, y: 0.3, w: 0.12, h: 0.12 },
      { x: 0.44, y: 0.05, w: 0.12, h: 0.12 },
    ]
    expect(arrangeHotspots(spread, 'landscape')).toEqual(spread)
  })

  it('a room proposal keeps five hotspots, laid out for both orientations', () => {
    const r = ok(newWorld(), {
      name: 'create_room',
      args: {
        fromExitId: 'north',
        name: 'Crowded Hall',
        description: 'Full of things.',
        backgroundPrompt: 'hall',
        exits: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
        hotspots: Array.from({ length: 6 }, (_, i) => ({ id: `thing-${i}`, label: `Thing ${i}`, kind: 'feature', x: 0.4, y: 0.4, w: 0.2, h: 0.2 })),
      },
    })
    const hall = Object.values(r.world.rooms).find((x) => x.name === 'Crowded Hall')!
    expect(hall.hotspots).toHaveLength(5)
    for (const o of ['portrait', 'landscape'] as const) {
      const rects = hall.hotspots.map((h) => h[o])
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i]!, rects[j]!)).toBe(false)
    }
  })
})
