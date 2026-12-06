import { describe, expect, it } from 'vitest'
import {
  AdventureSetupSchema,
  CallOutcomeSchema,
  DiceRollSchema,
  RecipeSchema,
  ResolvedEventSchema,
  TurnRecordSchema,
  WorldSchema,
  applyPlayerAction,
  assertFirestoreSafe,
  createAdventure,
  runTurn,
  type Resolution,
  type World,
} from '../index'
import { OPTS, SETUP, itemId, newWorld, ok, spawn } from './fixtures'

function busyResolutions(): { world: World; resolutions: Resolution[] } {
  const resolutions: Resolution[] = []
  const w0 = newWorld('serial')
  const r1 = runTurn(w0, [
    { name: 'create_room', args: { fromExitId: 'north', name: 'Tower', description: 'd', backgroundPrompt: 'b', exits: [{ id: 'up', label: 'up', locked: true }], groundItems: [{ name: 'Oil', description: '', class: 'consumable', tags: ['flammable', 'liquid'], spritePrompt: 'oil' }] } },
    { name: 'move', args: { exitId: 'north' } },
    { name: 'scar_room', args: { description: 'soot', editPrompt: 'add soot' } },
  ], OPTS)
  resolutions.push(r1)
  const s = spawn(r1.world, { inventory: [{ name: 'Club', description: '', class: 'weapon', tags: ['blunt'], spritePrompt: 'club', damage: { count: 1, sides: 6 } }] })
  const r2 = ok(s.world, [
    { name: 'speak', args: { characterId: s.id, line: 'Grr.' } },
    { name: 'attack', args: { attackerId: 'player', targetId: s.id, itemId: itemId(s.world, 'Short Sword') } },
  ])
  resolutions.push(r2)
  let w = r2.world
  for (let i = 0; i < 30 && w.adventure.combat; i++) {
    const r = applyPlayerAction(w, { kind: 'combat_attack', targetId: s.id, itemId: itemId(w, 'Short Sword') }, OPTS)
    resolutions.push(r)
    w = r.world
  }
  return { world: w, resolutions }
}

describe('serialisation', () => {
  it('a fresh adventure validates and is Firestore-safe', () => {
    const { world, events } = createAdventure(AdventureSetupSchema.parse(SETUP), {
      ownerUid: 'u',
      preset: 'noir',
      premise: '',
      artStyle: 'ink',
      seed: 's',
      nowMs: 0,
      orientation: 'portrait',
    })
    expect(WorldSchema.parse(world)).toEqual(world)
    assertFirestoreSafe(world)
    for (const e of events) ResolvedEventSchema.parse(e)
    expect(world.adventure.player.hotbar).toHaveLength(8)
  })

  it('worlds, events, rolls and outcomes survive JSON and their schemas unchanged', () => {
    const { world, resolutions } = busyResolutions()
    const roundTrip = JSON.parse(JSON.stringify(world)) as unknown
    expect(WorldSchema.parse(roundTrip)).toEqual(world)
    assertFirestoreSafe(world)
    const allTypes = new Set<string>()
    for (const r of resolutions) {
      WorldSchema.parse(r.world)
      assertFirestoreSafe(r.world)
      for (const e of r.events) {
        allTypes.add(e.type)
        expect(ResolvedEventSchema.parse(JSON.parse(JSON.stringify(e)))).toEqual(e)
      }
      for (const roll of r.rolls) DiceRollSchema.parse(roll)
      for (const o of r.outcomes) CallOutcomeSchema.parse(o)
      const record = {
        n: r.world.adventure.turn,
        storyTurn: r.world.adventure.turn,
        input: { kind: 'text', text: 'attack', ref: null, to: null, item: null },
        orientation: 'landscape',
        narration: 'Steel rings.',
        events: r.events,
        rolls: r.rolls,
        outcomes: r.outcomes,
        act: r.world.adventure.act,
        tension: r.world.adventure.tension,
        createdAtMs: 1,
      }
      assertFirestoreSafe(record)
      expect(TurnRecordSchema.parse(JSON.parse(JSON.stringify(record)))).toEqual(record)
    }
    expect([...allTypes]).toEqual(expect.arrayContaining(['turn_started', 'room_created', 'moved', 'room_scarred', 'attack', 'combat_started', 'image_requested']))
  })

  it('the same seed and inputs reproduce the exact same world', () => {
    expect(busyResolutions().world).toEqual(busyResolutions().world)
  })

  it('assertFirestoreSafe catches what Firestore rejects', () => {
    expect(() => assertFirestoreSafe({ a: undefined })).toThrow(/unsupported undefined at a/)
    expect(() => assertFirestoreSafe({ a: [[1]] })).toThrow(/nested array/)
    expect(() => assertFirestoreSafe({ d: new Date() })).toThrow(/class instance/)
    expect(() => assertFirestoreSafe({ n: Number.NaN })).toThrow(/non-finite/)
    expect(() => assertFirestoreSafe({ ok: [{ x: [1, null, 'a'] }] })).not.toThrow()
  })

  it('recipes validate', () => {
    const recipe = { pairKey: 'oil__torch', inputs: ['Oil', 'Torch'], result: { name: 'Firebomb', description: '', class: 'consumable', tags: ['explosive'], spritePrompt: 'bomb' }, createdAtMs: 0, uses: 1 }
    // Older docs without the M5 fields still parse (defaults).
    expect(RecipeSchema.parse(recipe)).toEqual({ ...recipe, refusal: null, source: 'llm', version: 1 })
  })
})
