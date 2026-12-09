import { describe, expect, it } from 'vitest'
import { MAX_DEATHS, applyPlayerAction, currentRoom, type Resolution, type World } from '../index'
import { OPTS, apply, eventOf, eventsOf, itemId, newWorld, ok, patch, spawn, types } from './fixtures'

function createAndEnterNorth(w: World): World {
  return ok(w, [
    { name: 'create_room', args: { fromExitId: 'north', name: 'Crypt', description: 'Damp.', backgroundPrompt: 'crypt', exits: [] } },
    { name: 'move', args: { exitId: 'north' } },
  ]).world
}

/** Repeat a direct combat action until combat ends (bounded). */
function fight(world: World, action: Parameters<typeof applyPlayerAction>[1], max = 60): { world: World; all: Resolution[] } {
  let w = world
  const all: Resolution[] = []
  for (let i = 0; i < max && w.adventure.combat; i++) {
    const r = applyPlayerAction(w, action, OPTS)
    if (r.rejections.length) throw new Error(JSON.stringify(r.rejections))
    all.push(r)
    w = r.world
  }
  return { world: w, all }
}

describe('combat', () => {
  it('starts with initiative when an enemy ambushes and it is then the player\'s turn', () => {
    const { world, id } = spawn(newWorld())
    const r = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } })
    const started = eventOf(r.events, 'combat_started')
    expect(started).toMatchObject({ initiatorId: id, enemyIds: [id] })
    expect(started.initiative).toHaveLength(2)
    const combat = r.world.adventure.combat!
    expect(combat.order[combat.turnIndex]!.id).toBe('player')
    expect(r.world.characters[id]!.trust).toBeLessThanOrEqual(-60)
    // a second enemy attack during combat is the engine's job
    expect(apply(r.world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).rejections[0]).toMatchObject({ code: 'in_combat' })
    expect(apply(r.world, { name: 'attack', args: { attackerId: id, targetId: id } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })

  it('fights to victory, dropping loot and lowering tension', () => {
    const { world, id } = spawn(newWorld(), {
      stats: { maxHp: 6, might: -2, agility: -2, wits: 0, armor: 0, damage: { count: 1, sides: 2 } },
      inventory: [{ name: 'Bone Charm', description: '', class: 'misc', tags: [], spritePrompt: 'charm' }],
    })
    const sword = itemId(world, 'Short Sword')
    const opened = ok(world, { name: 'attack', args: { attackerId: 'player', targetId: id, itemId: sword } })
    expect(opened.events[0]!.type).toBe('attack') // player strikes first; trust was already hostile
    expect(types(opened)).toContain('attack')
    // only one combat action per batch
    expect(apply(world, [
      { name: 'attack', args: { attackerId: 'player', targetId: id, itemId: sword } },
      { name: 'attack', args: { attackerId: 'player', targetId: id, itemId: sword } },
    ]).outcomes[1]!.status).not.toBe('accepted')

    const { world: after, all } = fight(opened.world, { kind: 'combat_attack', targetId: id, itemId: sword })
    expect(after.adventure.combat).toBeNull()
    expect(after.characters[id]!.status).toBe('defeated')
    const events = [...opened.events, ...all.flatMap((r) => r.events)]
    expect(events.some((e) => e.type === 'combat_ended' && e.outcome === 'victory')).toBe(true)
    expect(events.some((e) => e.type === 'character_defeated')).toBe(true)
    expect(currentRoom(after).groundItems.map((i) => i.name)).toContain('Bone Charm')
    expect(currentRoom(after).slots.every((s) => s.characterId !== id)).toBe(true)
    const attacks = all.flatMap((r) => eventsOf(r.events, 'attack'))
    expect(attacks.every((e) => e.roll.target === e.defense)).toBe(true)
    expect(after.adventure.player.stats.hp).toBeGreaterThan(0)
  })

  it('dies, wakes in the room the player came from with half HP and heals the surviving enemies', () => {
    const square = newWorld('death').adventure.currentRoomId
    let w = createAndEnterNorth(newWorld('death'))
    const cp = w.adventure.checkpoint!
    expect(cp.roomId).toBe(w.adventure.currentRoomId)
    // M20: waking is in the room the player came from (the checkpoint's previous room).
    expect(cp.previousRoomId).toBe(square)
    const s = spawn(w, { stats: { maxHp: 12, might: 2, agility: 2, wits: 0, armor: 1, damage: { count: 1, sides: 8 } } })
    w = patch(s.world, (x) => {
      x.adventure.player.stats.hp = 2
      x.adventure.checkpoint!.playerHp = 3 // restore gives at least half max HP
    })
    const opened = ok(w, { name: 'attack', args: { attackerId: s.id, targetId: 'player' } })
    const { world: after, all } = fight(opened.world, { kind: 'combat_defend' })
    const events = [...opened.events, ...all.flatMap((r) => r.events)]
    expect(events.some((e) => e.type === 'player_died')).toBe(true)
    expect(events.some((e) => e.type === 'combat_ended' && e.outcome === 'player_defeated')).toBe(true)
    expect(events.find((e) => e.type === 'checkpoint_restored')).toMatchObject({ roomId: square, hp: 10 })
    expect(after.adventure.player).toMatchObject({ deaths: 1 })
    expect(after.adventure.player.stats.hp).toBe(10)
    expect(after.adventure.currentRoomId).toBe(square)
    expect(after.adventure.status).toBe('active')
    expect(after.characters[s.id]!.stats.hp).toBe(after.characters[s.id]!.stats.maxHp)
  })

  it('rejects calls after the player dies in the same batch', () => {
    const w = patch(newWorld(), (x) => (x.adventure.player.stats.hp = 1))
    const r = apply(w, [
      { name: 'damage', args: { targetId: 'player', amount: 3, cause: 'spikes' } },
      { name: 'adjust_tension', args: { delta: 5, reason: 'x' } },
    ])
    expect(r.outcomes[0]!.status).toBe('accepted')
    expect(r.outcomes[1]).toMatchObject({ status: 'rejected', code: 'superseded' })
  })

  it('ends the adventure in defeat on the last life', () => {
    const w = patch(newWorld(), (x) => {
      x.adventure.player.stats.hp = 1
      x.adventure.player.deaths = MAX_DEATHS - 1
    })
    const r = ok(w, { name: 'damage', args: { targetId: 'player', amount: 3, cause: 'the drowned king' } })
    expect(r.world.adventure.status).toBe('ended')
    expect(r.world.adventure.ending).toMatchObject({ outcome: 'defeat' })
    expect(types(r)).toContain('adventure_ended')
  })

  it('flees back to the previous room on success, otherwise loses the turn', () => {
    const trials = Array.from({ length: 30 }, (_, i) => {
      let w = createAndEnterNorth(newWorld(`flee-${i}`))
      const s = spawn(w, { stats: { maxHp: 12, might: -2, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 2 } } })
      w = ok(s.world, { name: 'attack', args: { attackerId: s.id, targetId: 'player' } }).world
      const r = applyPlayerAction(w, { kind: 'combat_flee' }, OPTS)
      return { before: w, r, success: eventOf(r.events, 'flee_attempt').success }
    })
    const escaped = trials.filter((t) => t.success)
    const stuck = trials.filter((t) => !t.success)
    expect(escaped.length).toBeGreaterThan(0)
    expect(stuck.length).toBeGreaterThan(0)
    for (const { before, r } of escaped) {
      expect(r.world.adventure.combat).toBeNull()
      expect(r.world.adventure.currentRoomId).toBe(before.adventure.previousRoomId)
      expect(types(r)).toEqual(expect.arrayContaining(['combat_ended', 'moved', 'checkpoint_taken']))
    }
    for (const { r } of stuck) {
      expect(r.world.adventure.combat).not.toBeNull()
      expect(types(r)).toContain('attack') // enemy acted
    }
  })

  it('rejects combat actions outside combat and non-healing items in combat', () => {
    const w = newWorld()
    expect(applyPlayerAction(w, { kind: 'combat_defend' }, OPTS).rejections[0]).toMatchObject({ code: 'not_in_combat' })
    const { world, id } = spawn(w)
    const fighting = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    if (!fighting.adventure.combat) return
    expect(applyPlayerAction(fighting, { kind: 'combat_use_item', itemId: itemId(fighting, 'Torch') }, OPTS).rejections[0]).toMatchObject({ code: 'not_allowed' })
    const healed = applyPlayerAction(fighting, { kind: 'combat_use_item', itemId: itemId(fighting, 'Healing Draught') }, OPTS)
    expect(healed.rejections).toEqual([])
    expect(types(healed)).toContain('healed')
    expect(apply(fighting, { name: 'end_adventure', args: { outcome: 'victory', summary: 'x' } }).rejections[0]).toMatchObject({ code: 'in_combat' })
    expect(apply(fighting, { name: 'craft_item', args: { itemIdA: itemId(fighting, 'Torch'), itemIdB: itemId(fighting, 'Short Sword'), result: { name: 'x', description: '', class: 'misc', tags: [], spritePrompt: '' } } }).rejections[0]).toMatchObject({ code: 'in_combat' })
  })

  it('lets hostile reinforcements join a running fight', () => {
    const a = spawn(newWorld())
    const fighting = ok(a.world, { name: 'attack', args: { attackerId: a.id, targetId: 'player' } }).world
    if (!fighting.adventure.combat) return
    const b = spawn(fighting, { name: 'Second Ghoul' })
    expect(b.world.adventure.combat!.enemyIds).toEqual([a.id, b.id])
    expect(b.world.adventure.combat!.order).toHaveLength(3)
    const c = b.world.adventure.combat!
    expect(c.order[c.turnIndex]!.id).toBe('player')
  })

  it('requests a wounded sprite variant once when an enemy drops to half HP', () => {
    const { world, id } = spawn(newWorld(), { hostile: false, role: 'npc', stats: { maxHp: 8, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } } })
    const r = ok(world, [
      { name: 'damage', args: { targetId: id, amount: 4, cause: 'rockfall' } },
      { name: 'damage', args: { targetId: id, amount: 1, cause: 'rockfall' } },
    ])
    const variants = r.events.filter((e) => e.type === 'image_requested' && e.request.kind === 'sprite_variant')
    expect(variants).toHaveLength(1)
    expect(r.world.characters[id]!.sprite.activeVariant).toBe('wounded')
  })

  it('is deterministic: same seed and inputs give identical results', () => {
    const run = () => {
      const { world, id } = spawn(newWorld('same'))
      const sword = itemId(world, 'Short Sword')
      const opened = ok(world, { name: 'attack', args: { attackerId: 'player', targetId: id, itemId: sword } })
      return fight(opened.world, { kind: 'combat_attack', targetId: id, itemId: sword }).all.map((r) => r.rolls)
    }
    expect(run()).toEqual(run())
  })
})
