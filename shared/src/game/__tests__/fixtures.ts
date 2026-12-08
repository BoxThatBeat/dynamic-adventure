import {
  applyToolCalls,
  createAdventure,
  type AdventureSetup,
  type EventOf,
  type EventType,
  type ResolvedEvent,
  type EngineOptions,
  type RawToolCall,
  type Resolution,
  type World,
} from '../index'

export const OPTS: EngineOptions = { orientation: 'landscape' }

export const SETUP: AdventureSetup = {
  title: 'The Sunken Bell',
  outline: [
    { title: 'Arrival', summary: 'Reach the drowned village.', goal: 'Find the bell tower', beats: [] },
    { title: 'Descent', summary: 'Into the flooded crypt.', goal: 'Recover the clapper', beats: [] },
    { title: 'The Tolling', summary: 'Ring the bell.', goal: 'Silence the drowned king', beats: [] },
  ],
  firstRoom: {
    name: 'Village Square',
    description: 'A muddy square around a dry fountain.',
    backgroundPrompt: 'a muddy village square at dusk, dry stone fountain',
    exits: [
      { id: 'north', label: 'A lane to the bell tower' },
      { id: 'east', label: 'A barred cellar door', locked: true },
    ],
    hotspots: [
      { id: 'fountain', label: 'Dry fountain', kind: 'feature', x: 0.4, y: 0.5, w: 0.2, h: 0.2 },
      { id: 'lane', label: 'North lane', kind: 'exit', targetId: 'north', x: 0.45, y: 0.1, w: 0.1, h: 0.3 },
    ],
    groundItems: [{ name: 'Rope', description: 'A coil of hemp rope.', class: 'tool', tags: ['rope', 'climbing'], spritePrompt: 'coil of rope' }],
  },
  startingItems: [
    { name: 'Short Sword', description: 'Reliable.', class: 'weapon', tags: ['sharp', 'metal'], spritePrompt: 'short sword', damage: { count: 1, sides: 6, bonus: 1 }, attackBonus: 1 },
    { name: 'Torch', description: 'Burning.', class: 'tool', tags: ['fire', 'light_source', 'wood'], spritePrompt: 'lit torch' },
    { name: 'Healing Draught', description: 'Bitter.', class: 'consumable', tags: ['drinkable', 'healing'], spritePrompt: 'small vial', heal: 5, uses: 2 },
  ],
}

export function newWorld(seed = 'test-seed'): World {
  return createAdventure(SETUP, {
    ownerUid: 'uid-1',
    preset: 'fantasy',
    premise: 'A bell that rings underwater.',
    artStyle: 'painterly',
    seed,
    nowMs: 1_700_000_000_000,
    orientation: 'landscape',
  }).world
}

export function apply(world: World, calls: RawToolCall[] | RawToolCall): Resolution {
  return applyToolCalls(world, Array.isArray(calls) ? calls : [calls], OPTS)
}

/** Apply calls and assert none were rejected. */
export function ok(world: World, calls: RawToolCall[] | RawToolCall): Resolution {
  const r = apply(world, calls)
  if (r.rejections.length) throw new Error(`unexpected rejection: ${JSON.stringify(r.rejections)}`)
  return r
}

export function itemId(world: World, name: string): string {
  const it = world.adventure.player.hotbar.find((i) => i?.name === name)
  if (!it) throw new Error(`no ${name} in hotbar`)
  return it.id
}

export const ENEMY_STATS = { maxHp: 8, might: 1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } }

export function spawn(world: World, overrides: Record<string, unknown> = {}): { world: World; id: string } {
  const r = ok(world, {
    name: 'spawn_character',
    args: {
      name: 'Bog Ghoul',
      description: 'A dripping ghoul.',
      spritePrompt: 'ghoul',
      role: 'enemy',
      hostile: true,
      species: 'ghoul',
      personality: 'hungry',
      goal: 'eat',
      stats: ENEMY_STATS,
      ...overrides,
    },
  })
  const ev = r.events.find((e) => e.type === 'character_spawned')
  if (!ev || ev.type !== 'character_spawned') throw new Error('no spawn')
  return { world: r.world, id: ev.characterId }
}

/** Set fields on a world copy (test setup only). */
export function patch(world: World, fn: (w: World) => void): World {
  const copy = JSON.parse(JSON.stringify(world)) as World
  fn(copy)
  return copy
}

/** First event of a type (throws if absent), narrowed. */
export function eventOf<T extends EventType>(events: readonly ResolvedEvent[], type: T): EventOf<T> {
  const found = events.find((e): e is EventOf<T> => e.type === type)
  if (!found) throw new Error(`no ${type} event in ${events.map((e) => e.type).join(', ')}`)
  return found
}

export function eventsOf<T extends EventType>(events: readonly ResolvedEvent[], type: T): EventOf<T>[] {
  return events.filter((e): e is EventOf<T> => e.type === type)
}

export function types(r: Resolution): string[] {
  return r.events.map((e) => e.type)
}

/**
 * M13: pretend the player has already reached `n` places in the current act (the places rule of
 * advance_act). Ids need not exist: only the count per act is read.
 */
export function withPlaces(world: World, n: number): World {
  return patch(world, (w) => {
    const act = w.adventure.act
    w.adventure.firstVisits = [
      ...(w.adventure.firstVisits ?? []).filter((v) => v.act !== act),
      ...Array.from({ length: n }, (_, i) => ({ roomId: `room-90${i}-somewhere`, turn: w.adventure.actStartedTurn, act })),
    ]
  })
}

/** A save as it was before M13: no pacing profile (legacy rules), no encounter or visit records. */
export function legacyWorld(seed = 'test-seed'): World {
  return patch(newWorld(seed), (w) => {
    const adv = w.adventure as Partial<World['adventure']>
    delete adv.pacingProfile
    delete adv.encounters
    delete adv.firstVisits
  })
}
