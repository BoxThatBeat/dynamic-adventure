import { expect } from 'vitest'
import { applyPlayerAction, createAdventure, type Resolution, type TurnRecord, type World } from '../../index'
import { ENEMY_STATS, OPTS, SETUP, ok, patch } from './fixtures'

/**
 * A story log built the way the server builds it (one TurnRecord per resolution), for the recap
 * (M7) and storybook (M15) tests.
 */

export class Story {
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
  /** Replace the newest entry's narration (and optionally what the player typed). */
  narrate(narration: string, input?: string) {
    const last = this.turns.at(-1)!
    last.narration = narration
    if (input !== undefined) last.input.text = input
    return this
  }
  set(fn: (w: World) => void) {
    this.world = patch(this.world, fn)
  }
  get recap() {
    return { adventure: this.world.adventure, turns: this.turns, rooms: this.world.rooms, characters: this.world.characters }
  }
}

export const scar = (description: string) => ({ name: 'scar_room', args: { description, editPrompt: `${description}; keep the rest` } })

export function fullStory(): Story {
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

