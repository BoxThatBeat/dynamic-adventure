import { describe, expect, it } from 'vitest'
import { DEFAULT_SLOTS, HANDS_FULL, HOTBAR_SIZE, RoomSchema, applyPlayerAction, createAdventure, currentRoom, hotspotUsable, visitedRoomIds, type Resolution, type World } from '../index'
import { OPTS, SETUP, apply, eventOf, itemId, newWorld, ok, patch, spawn, types } from './fixtures'

/** A main quest that needs the old sexton alive (as in objectives.test.ts). */
function questWorld(): World {
  const objective = {
    title: 'Ring the bell',
    description: 'Bring the clapper to the old sexton.',
    milestones: [{ steps: [{ type: 'deliver_item' as const, item: 'Bell Clapper', character: 'Old Sexton' }] }, { steps: [{ type: 'reach_room' as const, room: 'Bell Tower' }] }, { steps: [{ type: 'reach_room' as const, room: 'Belfry' }] }],
    keepAlive: ['Old Sexton'],
  }
  return createAdventure({ ...SETUP, objective }, { ownerUid: 'uid-1', preset: 'fantasy', premise: '', artStyle: 'painterly', seed: 'objectives', nowMs: 1_700_000_000_000, orientation: 'landscape' }).world
}
const SEXTON = {
  name: 'Old Sexton',
  description: 'Keeper of the bells.',
  spritePrompt: 'old man',
  role: 'npc',
  hostile: false,
  species: 'human',
  personality: 'kind',
  goal: 'ring the bell',
  stats: { maxHp: 6, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } },
}
function killSexton(w: World, id: string): Resolution {
  let r = apply(w, { name: 'attack', args: { attackerId: 'player', targetId: id } })
  for (let i = 0; i < 40 && !r.events.some((e) => e.type === 'player_died'); i++) {
    r = r.world.adventure.combat ? applyPlayerAction(r.world, { kind: 'combat_attack', targetId: id, itemId: null }, OPTS) : apply(r.world, { name: 'attack', args: { attackerId: 'player', targetId: id } })
  }
  return r
}

/** The village square (first room) → a crypt behind the north lane; the player stands in the crypt. */
function inCrypt(seed = 'm20'): { world: World; square: string; crypt: string } {
  const w = newWorld(seed)
  const square = w.adventure.currentRoomId
  const r = ok(w, [
    { name: 'create_room', args: { fromExitId: 'north', name: 'Crypt', description: 'Damp.', backgroundPrompt: 'crypt', exits: [] } },
    { name: 'move', args: { exitId: 'north' } },
  ])
  return { world: r.world, square, crypt: r.world.adventure.currentRoomId }
}

/** Put the player at 1 HP, so the next blow fells them. */
const frail = (w: World) => patch(w, (x) => (x.adventure.player.stats.hp = 1))

describe('M20 death: wake where you came from', () => {
  it('a fall in the second room wakes the player in the room they came from, out of the fight', () => {
    const { world, square, crypt } = inCrypt()
    const ghoul = spawn(world)
    // The ghoul attacks, the player is down to 1 HP and falls to the next hit.
    let w = ok(frail(ghoul.world), { name: 'attack', args: { attackerId: ghoul.id, targetId: 'player' } }).world
    for (let i = 0; i < 60 && w.adventure.player.deaths === 0; i++) w = applyPlayerAction(w, { kind: 'combat_defend' }, OPTS).world
    expect(w.adventure.player.deaths).toBe(1)
    expect(w.adventure.currentRoomId).toBe(square)
    expect(w.adventure.combat).toBeNull()
    expect(w.characters[ghoul.id]).toMatchObject({ status: 'active', roomId: crypt, hostile: true, stats: { hp: 8 } })
    // The next fall here wakes them here (they have not moved on).
    expect(w.adventure.checkpoint).toMatchObject({ roomId: square, previousRoomId: null })
    expect(w.adventure.previousRoomId).toBeNull()
  })

  it('a story death (damage) wakes them in the previous room too, with the restore announced', () => {
    const { world, square } = inCrypt()
    const r = ok(frail(world), { name: 'damage', args: { targetId: 'player', amount: 3, cause: 'falling stones' } })
    expect(eventOf(r.events, 'checkpoint_restored')).toMatchObject({ roomId: square })
    expect(eventOf(r.events, 'checkpoint_restored').summary).toMatch(/wakes in Village Square with \d+ HP\./)
    expect(r.world.adventure.currentRoomId).toBe(square)
    // Health as on entering the room they fell in (full here), at least half.
    expect(r.world.adventure.player.stats.hp).toBe(20)
  })

  it('walking back in on the enemy restarts the fight at once', () => {
    const { world, crypt } = inCrypt()
    const ghoul = spawn(world)
    const fell = ok(frail(ghoul.world), { name: 'damage', args: { targetId: 'player', amount: 3, cause: 'the ghoul' } }).world
    expect(fell.adventure.combat).toBeNull()
    const back = ok(fell, { name: 'move', args: { exitId: 'north' } })
    expect(back.world.adventure.currentRoomId).toBe(crypt)
    expect(types(back)).toEqual(expect.arrayContaining(['moved', 'checkpoint_taken', 'combat_started']))
    expect(back.world.adventure.combat).toMatchObject({ roomId: crypt, enemyIds: [ghoul.id] })
    const c = back.world.adventure.combat!
    expect(c.order[c.turnIndex]!.id).toBe('player')
  })

  it('in the first room (nowhere they came from) they wake where they are, and the fight goes on with them to move first', () => {
    const ghoul = spawn(newWorld('first-room'))
    const here = ghoul.world.adventure.currentRoomId
    const opened = ok(frail(ghoul.world), { name: 'attack', args: { attackerId: ghoul.id, targetId: 'player' } }).world
    const encounters = opened.adventure.encounters.length
    let r = applyPlayerAction(opened, { kind: 'combat_defend' }, OPTS)
    for (let i = 0; i < 60 && r.world.adventure.player.deaths === 0; i++) r = applyPlayerAction(r.world, { kind: 'combat_defend' }, OPTS)
    expect(r.world.adventure.currentRoomId).toBe(here)
    const died = r.events.findIndex((e) => e.type === 'player_died')
    const after = r.events.slice(died).map((e) => e.type)
    expect(after).toEqual(expect.arrayContaining(['combat_ended', 'checkpoint_restored', 'combat_started']))
    // No blow lands between waking and the player's first move.
    expect(after.slice(after.indexOf('combat_started')).filter((t) => t === 'attack')).toEqual([])
    const c = r.world.adventure.combat!
    expect(c).toMatchObject({ roomId: here, enemyIds: [ghoul.id], round: 1 })
    expect(c.order[c.turnIndex]!.id).toBe('player')
    expect(r.world.characters[ghoul.id]!.stats.hp).toBe(8) // enemies recover as before
    expect(r.world.adventure.encounters.length).toBe(encounters) // the same fight, not a new encounter
    // The player can act at once.
    expect(applyPlayerAction(r.world, { kind: 'combat_defend' }, OPTS).rejections).toEqual([])
  })

  it('a hostile who only threatened starts the fight when the player walks in', () => {
    const { world, square, crypt } = inCrypt()
    const lurker = spawn(world, { name: 'Lurker' })
    expect(lurker.world.adventure.combat).toBeNull()
    const away = ok(lurker.world, { name: 'move', args: { exitId: 'south' } }).world
    expect(away.adventure.currentRoomId).toBe(square)
    const before = away.adventure.encounters.length
    const back = ok(away, { name: 'move', args: { exitId: 'north' } })
    expect(back.world.adventure.currentRoomId).toBe(crypt)
    expect(back.world.adventure.combat?.enemyIds).toEqual([lurker.id])
    expect(back.world.adventure.encounters.length).toBe(before + 1)
  })

  it('friendly people do not start a fight; the defeated stay down', () => {
    const { world } = inCrypt()
    const friend = spawn(world, { name: 'Sexton', hostile: false, role: 'npc' })
    const away = ok(friend.world, { name: 'move', args: { exitId: 'south' } }).world
    expect(ok(away, { name: 'move', args: { exitId: 'north' } }).world.adventure.combat).toBeNull()
  })

  it('a lost quest ("death" by objective) wakes the player in the previous room in the same way', () => {
    const w = questWorld()
    const square = w.adventure.currentRoomId
    const crypt = ok(w, [
      { name: 'create_room', args: { fromExitId: 'north', name: 'Crypt', description: 'Damp.', backgroundPrompt: 'crypt', exits: [] } },
      { name: 'move', args: { exitId: 'north' } },
    ]).world
    const { world, id } = spawn(crypt, SEXTON)
    const r = killSexton(world, id)
    expect(eventOf(r.events, 'player_died')).toMatchObject({ kind: 'objective_lost' })
    expect(r.world.adventure.currentRoomId).toBe(square)
    expect(eventOf(r.events, 'checkpoint_restored')).toMatchObject({ roomId: square })
    // The sexton lives again where he fell; he is hostile (the player attacked him), so walking
    // back in starts that fight again.
    expect(r.world.characters[id]).toMatchObject({ status: 'active', hostile: true })
    expect(r.world.adventure.combat).toBeNull()
  })
})

describe('M20 picking things up is all or nothing', () => {
  function fullHotbar(w: World): World {
    return patch(w, (x) => {
      x.adventure.player.hotbar = x.adventure.player.hotbar.map((it, i) => it ?? { ...x.adventure.player.hotbar[0]!, id: `item-90${i}-pebble`, name: `Pebble ${i}` })
    })
  }

  it('the ground tray: with full hands the item stays on the ground, with the reason', () => {
    const w = fullHotbar(newWorld())
    const rope = currentRoom(w).groundItems[0]!
    const r = applyPlayerAction(w, { kind: 'pick_up', itemId: rope.id }, OPTS)
    expect(r.rejections[0]).toMatchObject({ code: 'capacity', reason: HANDS_FULL })
    expect(HANDS_FULL).toMatch(/hands are full/)
    expect(currentRoom(r.world).groundItems.map((i) => i.id)).toEqual([rope.id])
    expect(r.world.adventure.player.hotbar.every((it) => it !== null)).toBe(true)
    expect(r.world.adventure.player.hotbar).toHaveLength(HOTBAR_SIZE)
  })

  it('the storyteller (give_item from the ground): with full hands nothing moves, instead of taking and dropping it again', () => {
    const w = fullHotbar(newWorld())
    const rope = currentRoom(w).groundItems[0]!
    const r = apply(w, { name: 'give_item', args: { itemId: rope.id } })
    expect(r.rejections[0]).toMatchObject({ code: 'capacity', reason: HANDS_FULL })
    expect(types(r)).not.toContain('item_received')
    expect(currentRoom(r.world).groundItems).toEqual(currentRoom(w).groundItems)
  })

  it('a successful pick-up leaves the ground and lands in the hotbar in the same step; a second one says it is already carried', () => {
    const w = newWorld()
    const rope = currentRoom(w).groundItems[0]!
    const r = applyPlayerAction(w, { kind: 'pick_up', itemId: rope.id }, OPTS)
    expect(r.rejections).toEqual([])
    expect(currentRoom(r.world).groundItems).toEqual([])
    expect(r.world.adventure.player.hotbar.some((it) => it?.id === rope.id)).toBe(true)
    expect(applyPlayerAction(r.world, { kind: 'pick_up', itemId: rope.id }, OPTS).rejections[0]).toMatchObject({ code: 'not_allowed', reason: 'you are already carrying that' })
    expect(apply(r.world, { name: 'give_item', args: { itemId: rope.id } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })

  it('an item whose id is already carried gets a fresh id instead of shadowing the first', () => {
    const w = newWorld()
    const sword = itemId(w, 'Short Sword')
    const dup = patch(w, (x) => {
      currentRoom(x).groundItems.push({ ...x.adventure.player.hotbar[0]!, name: 'Short Sword' })
    })
    const r = applyPlayerAction(dup, { kind: 'pick_up', itemId: sword }, OPTS)
    expect(r.rejections).toEqual([])
    const ids = r.world.adventure.player.hotbar.flatMap((it) => (it ? [it.id] : []))
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.filter((id) => id === sword)).toHaveLength(1)
    expect(currentRoom(r.world).groundItems.some((it) => it.id === sword)).toBe(false)
  })

  it('an item hotspot stops offering "take" once its thing is no longer on the ground', () => {
    const w = newWorld()
    const rope = currentRoom(w).groundItems[0]!
    const hotspot = { id: 'rope-glint', kind: 'item' as const, targetId: rope.id }
    expect(hotspotUsable(currentRoom(w), hotspot)).toBe(true)
    const picked = applyPlayerAction(w, { kind: 'pick_up', itemId: rope.id }, OPTS).world
    expect(hotspotUsable(currentRoom(picked), hotspot)).toBe(false)
    // Features and exits are unaffected; an item hotspot with no target stays as before.
    expect(hotspotUsable(currentRoom(picked), { id: 'fountain', kind: 'feature', targetId: null })).toBe(true)
    expect(hotspotUsable(currentRoom(picked), { id: 'glint', kind: 'item', targetId: null })).toBe(true)
    expect(hotspotUsable({ usedHotspotIds: [] }, hotspot)).toBe(true) // older callers without the ground list
  })
})

describe('M20: characters stand on the ground line; rooms saved before it still load', () => {
  it('default portrait feet are near the bottom of the picture; landscape unchanged', () => {
    expect(DEFAULT_SLOTS.map((s) => s.portrait.y)).toEqual([0.86, 0.86, 0.82, 0.8])
    expect(DEFAULT_SLOTS.map((s) => s.landscape.y)).toEqual([0.9, 0.9, 0.82, 0.82])
  })

  it('a room saved with the old mid-picture portrait slots reads as the new ground line; other positions are kept', () => {
    const room = JSON.parse(JSON.stringify(currentRoom(newWorld())))
    const old = [0.5, 0.5, 0.46, 0.44]
    room.slots.forEach((s: { portrait: { y: number } }, i: number) => (s.portrait.y = old[i]!))
    room.slots[0].characterId = 'char-1-mira'
    const parsed = RoomSchema.parse(room)
    expect(parsed.slots.map((s) => s.portrait)).toEqual(DEFAULT_SLOTS.map((s) => s.portrait))
    expect(parsed.slots[0]!.characterId).toBe('char-1-mira')
    expect(parsed.slots.map((s) => s.landscape)).toEqual(DEFAULT_SLOTS.map((s) => s.landscape))
    // Today's positions, and a slot the game does not know, are left alone.
    expect(RoomSchema.parse(parsed).slots).toEqual(parsed.slots)
    room.slots[0].id = 'balcony'
    expect(RoomSchema.parse(room).slots[0]!.portrait.y).toBe(0.5)
  })
})

describe('M20: places already visited', () => {
  it('from the first-visit record, plus where the player is, came from and last rested; old saves without the record', () => {
    const adv = { currentRoomId: 'room-6-crypt', previousRoomId: 'room-4-well', checkpoint: { roomId: 'room-2-lane', previousRoomId: 'room-1-square', turn: 3, playerHp: 10 }, firstVisits: [{ roomId: 'room-7-bell', turn: 0, act: 1 as const }] }
    expect([...visitedRoomIds(adv)].sort()).toEqual(['room-1-square', 'room-2-lane', 'room-4-well', 'room-6-crypt', 'room-7-bell'])
    expect([...visitedRoomIds({ currentRoomId: 'room-1-square', previousRoomId: null, checkpoint: null })]).toEqual(['room-1-square'])
  })
})
