import { describe, expect, it } from 'vitest'
import { applyPlayerAction, createAdventure, type Resolution, type TurnRecord, type World } from './index'
import { MAX_KEY_SCENES, adventureStats, backgroundChainAt, endingEntry, logIsComplete, scenePlacements, selectKeyScenes, spriteChainAt, type KeyScene } from './recap'
import { ENEMY_STATS, OPTS, SETUP, ok, patch, spawn } from './game/__tests__/fixtures'

/** Builds a log the way the server does: one TurnRecord per resolution. */
class Story {
  world: World
  turns: TurnRecord[] = []
  constructor() {
    const created = createAdventure(SETUP, { ownerUid: 'u', preset: 'fantasy', premise: '', artStyle: 'painterly', seed: 'recap', nowMs: 1, orientation: 'landscape' })
    this.world = created.world
    this.record(created.events, 'system')
  }
  private record(events: Resolution['events'], kind: TurnRecord['input']['kind'] = 'text') {
    const a = this.world.adventure
    this.turns.push({
      n: this.turns.length,
      storyTurn: a.turn,
      input: { kind, text: 'x', ref: null, to: null, item: null },
      orientation: 'landscape',
      narration: kind === 'system' ? 'You arrive.' : `entry ${this.turns.length}`,
      events,
      rolls: [],
      outcomes: [],
      act: a.act,
      tension: a.tension,
      createdAtMs: this.turns.length,
    })
  }
  apply(r: Resolution) {
    this.world = r.world
    this.record(r.events)
    return r
  }
  calls(...calls: { name: string; args: Record<string, unknown> }[]) {
    return this.apply(ok(this.world, calls))
  }
  set(fn: (w: World) => void) {
    this.world = patch(this.world, fn)
  }
  get recap() {
    return { adventure: this.world.adventure, turns: this.turns, rooms: this.world.rooms, characters: this.world.characters }
  }
}

const scar = (description: string) => ({ name: 'scar_room', args: { description, editPrompt: `${description}; keep the rest` } })
const kinds = (scenes: KeyScene[]) => scenes.map((s) => s.kind)

function fullStory(): Story {
  const s = new Story()
  // A short story on the old (pre-M13) pacing: the recap does not care how long the story was.
  s.set((w) => void (w.adventure.pacingProfile = 'legacy'))
  const firstRoom = s.world.adventure.currentRoomId
  // A friend, a scar in the first room, a new room, a fight won there, a new look, an act change, the end.
  s.calls({ name: 'spawn_character', args: { name: 'Mira', description: 'A ferrywoman.', spritePrompt: 'ferrywoman', role: 'npc', hostile: false, species: 'human', personality: 'kind', goal: 'cross', stats: { maxHp: 8, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 3 } } } })
  s.calls(scar('The fountain is cracked in two'))
  s.calls(
    { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Lane', description: 'A lane.', backgroundPrompt: 'a lane', exits: [] } },
    { name: 'move', args: { exitId: 'north' } },
  )
  const spawned = s.calls({ name: 'spawn_character', args: { name: 'Bog Ghoul', description: 'A ghoul.', spritePrompt: 'ghoul', role: 'enemy', hostile: true, species: 'ghoul', personality: 'hungry', goal: 'eat', stats: ENEMY_STATS } })
  const ghoul = { id: spawned.events.flatMap((e) => (e.type === 'character_spawned' ? [e.characterId] : []))[0]! }
  s.calls({ name: 'attack', args: { attackerId: 'player', targetId: ghoul.id } })
  s.set((w) => {
    w.characters[ghoul.id]!.stats.hp = 1
  })
  for (let i = 0; i < 20 && s.world.adventure.combat; i++) s.apply(applyPlayerAction(s.world, { kind: 'combat_attack', targetId: ghoul.id, itemId: null }, OPTS))
  s.calls(scar('Rubble blocks half the lane'))
  s.set((w) => Object.assign(w.adventure, { turn: 8, tension: 40 }))
  s.calls({ name: 'advance_act', args: { reason: 'found the tower' } })
  s.set((w) => Object.assign(w.adventure, { act: 3, turn: 30, actStartedTurn: 20 }))
  s.calls({ name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'The bell rang once, and the village slept.' } })
  expect(s.world.adventure.status).toBe('ended')
  expect(firstRoom).not.toBe(s.world.adventure.currentRoomId)
  return s
}

describe('key scene selection (M7)', () => {
  it('keeps the opening and the ending and the big beats, in story order, deterministically', () => {
    const s = fullStory()
    const scenes = selectKeyScenes(s.recap)
    expect(scenes[0]).toMatchObject({ kind: 'opening', n: 0, caption: 'Where it began: Village Square', approximate: false })
    expect(scenes.at(-1)).toMatchObject({ kind: 'ending', caption: 'A bittersweet end', detail: expect.stringContaining('The bell rang once') })
    expect(kinds(scenes)).toEqual(expect.arrayContaining(['act', 'victory', 'scar']))
    expect(scenes.length).toBeLessThanOrEqual(MAX_KEY_SCENES)
    const order = scenes.map((x) => x.n * 100 + x.eventIndex)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(selectKeyScenes(s.recap)).toEqual(scenes)
    // The victory scene shows the defeated foe as fallen, in the room the fight happened in.
    const victory = scenes.find((x) => x.kind === 'victory')!
    expect(victory.caption).toBe('Defeated Bog Ghoul')
    expect(victory.roomId).toBe(s.world.adventure.currentRoomId)
    expect(victory.characters).toEqual([expect.objectContaining({ fallen: true })])
  })

  it('records the scars a room had at the time of each scene', () => {
    const s = fullStory()
    const scenes = selectKeyScenes(s.recap)
    const lane = s.world.adventure.currentRoomId
    const laneScars = s.world.rooms[lane]!.background.scars.map((x) => x.id)
    expect(laneScars).toHaveLength(1)
    // The fight happened before the lane was scarred; the ending after.
    expect(scenes.find((x) => x.kind === 'victory')!.scarIds).toEqual([])
    expect(scenes.find((x) => x.kind === 'ending')!.scarIds).toEqual(laneScars)
    // The background chain picks that link (newest first), else the base.
    const room = patch(s.world, (w) => {
      const v = w.rooms[lane]!.background.variants.landscape!
      v.assetId = 'bg-base'
      v.scars = [{ scarId: laneScars[0]!, assetId: 'bg-scar-1' }]
    }).rooms[lane]!
    expect(backgroundChainAt(room, 'landscape', [])).toEqual(['bg-base'])
    expect(backgroundChainAt(room, 'landscape', laneScars)).toEqual(['bg-scar-1', 'bg-base'])
    expect(backgroundChainAt(room, 'portrait', laneScars)).toEqual([])
  })

  it('caps the count, at most two of a kind and one per room for repeatable kinds', () => {
    const s = new Story()
    for (let i = 0; i < 4; i++) {
      s.calls({ name: 'create_room', args: { fromExitId: i === 0 ? 'north' : 'on', name: `Hall ${i}`, description: 'A hall.', backgroundPrompt: 'a hall', exits: [{ id: 'on', label: 'On' }] } }, { name: 'move', args: { exitId: i === 0 ? 'north' : 'on' } })
      s.calls(scar(`Scorch ${i}`))
      s.calls(scar(`Crack ${i}`))
    }
    // Eight drawn scars in four rooms: only the first of each room counts, and two at most.
    const scenes = selectKeyScenes(s.recap, 4)
    expect(kinds(scenes)).toEqual(['opening', 'scar', 'scar'])
    expect(scenes.map((x) => x.caption)).toEqual(['Where it began: Village Square', 'Scorch 0', 'Scorch 1'])
    expect(kinds(selectKeyScenes(s.recap, 2))).toEqual(['opening', 'scar'])
    expect(kinds(selectKeyScenes(s.recap, 1))).toEqual(['opening'])
  })

  it('makes sense of sparse and broken logs', () => {
    const s = new Story()
    // Only the opening: one scene.
    expect(kinds(selectKeyScenes(s.recap))).toEqual(['opening'])
    // Nothing loaded at all: one scene of where the story stands, flagged as the final state.
    expect(selectKeyScenes({ ...s.recap, turns: [] })).toEqual([expect.objectContaining({ kind: 'opening', approximate: true, roomId: s.world.adventure.currentRoomId })])
    // A log that misses its start: scenes use the final state and say so.
    const full = fullStory()
    const partial = selectKeyScenes({ ...full.recap, turns: full.turns.slice(2) })
    expect(partial.every((x) => x.approximate)).toBe(true)
    const lane = full.world.adventure.currentRoomId
    expect(partial.find((x) => x.kind === 'victory')!.scarIds).toEqual(full.world.rooms[lane]!.background.scars.map((x) => x.id))
    expect(logIsComplete(full.turns)).toBe(true)
    expect(logIsComplete(full.turns.slice(1))).toBe(false)
  })
})

describe('scene art helpers', () => {
  it('walks a sprite variant chain back to the base', () => {
    const s = new Story()
    const { world, id } = spawn(s.world, { hostile: false, role: 'npc' })
    const c = patch(world, (w) => {
      const ch = w.characters[id]!
      ch.sprite.assetId = 'base'
      ch.sprite.variants = [
        { key: 'armoured', description: 'armour', editPrompt: '', parentKey: null, assetId: 'arm', createdTurn: 1, drawn: true },
        { key: 'wounded', description: 'hurt', editPrompt: '', parentKey: 'armoured', assetId: null, createdTurn: 2, drawn: true },
      ]
    }).characters[id]!
    expect(spriteChainAt(c, null)).toEqual(['base'])
    expect(spriteChainAt(c, 'armoured')).toEqual(['arm', 'base'])
    expect(spriteChainAt(c, 'wounded')).toEqual(['arm', 'base']) // the wounded edit is not drawn yet
    expect(spriteChainAt(c, 'gone')).toEqual(['base'])
  })

  it('places characters in their slot at the time, else the first free default slot', () => {
    const s = new Story()
    const room = s.world.rooms[s.world.adventure.currentRoomId]!
    const placed = scenePlacements(
      room,
      [
        { id: 'a', slotId: 'right', variant: null, fallen: false },
        { id: 'b', slotId: null, variant: null, fallen: false },
        { id: 'c', slotId: 'right', variant: null, fallen: true },
      ],
      'portrait',
    )
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(placed[0]!.position).toEqual(room.slots.find((x) => x.id === 'right')!.portrait)
    expect(placed[1]!.position).toEqual(room.slots.find((x) => x.id === 'left')!.portrait)
    expect(placed[2]!.position).toEqual(room.slots.find((x) => x.id === 'center-left')!.portrait)
  })
})

describe('adventure stats', () => {
  it('counts turns, rooms entered, characters met, fights, crafts and deaths', () => {
    const s = fullStory()
    const stats = adventureStats(s.world.adventure, s.turns, s.world.rooms, s.world.characters)
    expect(stats).toEqual({ turns: 30, rooms: 2, characters: 2, fights: 1, crafts: 0, deaths: 0 })
    // From the log alone (no docs) the counts agree.
    expect(adventureStats(s.world.adventure, s.turns)).toEqual(stats)
    expect(endingEntry(s.turns)?.n).toBe(s.turns.length - 1)
    expect(endingEntry(s.turns.slice(0, 3))).toBeNull()
  })
})
