import { describe, expect, it } from 'vitest'
import {
  MAX_DRAWN_SCARS_PER_ADVENTURE,
  MAX_DRAWN_SCARS_PER_ROOM,
  MAX_DRAWN_VARIANTS_PER_ADVENTURE,
  MAX_DRAWN_VARIANTS_PER_CHARACTER,
  applyCombatPass,
  applyPlayerAction,
  currentRoom,
  ensureOrientation,
  imageRequestsOf,
  scarEditsLeft,
  variantEditsLeft,
  type World,
} from '../index'
import { OPTS, apply, eventOf, eventsOf, itemId, newWorld, ok, patch, spawn, types } from './fixtures'

const scar = (i: number) => ({ name: 'scar_room', args: { description: `change ${i}`, editPrompt: `edit ${i}` } })
const alter = (id: string, key: string) => ({ name: 'alter_character_appearance', args: { characterId: id, variantKey: key, description: `${key} look`, editPrompt: `make them ${key}` } })

describe('scar caps (M6)', () => {
  it('draws the first scars, then records further ones as text only', () => {
    let w = newWorld()
    for (let i = 0; i < MAX_DRAWN_SCARS_PER_ROOM; i++) {
      const r = ok(w, scar(i))
      expect(imageRequestsOf(r.events)).toHaveLength(1)
      w = r.world
    }
    expect(scarEditsLeft(w, w.adventure.currentRoomId)).toBe(0)
    const r = ok(w, scar(9))
    expect(r.outcomes[0]!.status).toBe('clamped')
    expect(r.outcomes[0]!.clamps[0]).toMatchObject({ field: 'drawn', applied: false })
    expect(imageRequestsOf(r.events)).toHaveLength(0)
    expect(eventOf(r.events, 'room_scarred')).toMatchObject({ drawn: false, description: 'change 9' })
    const room = currentRoom(r.world)
    expect(room.background.scars.map((s) => s.drawn)).toEqual([true, true, true, false])
    // the chain for the generated orientation only holds drawn scars
    expect(room.background.variants.landscape!.scars).toHaveLength(MAX_DRAWN_SCARS_PER_ROOM)
  })

  it('replays only drawn scars onto a newly shown orientation, in order', () => {
    let w = newWorld()
    for (let i = 0; i < MAX_DRAWN_SCARS_PER_ROOM + 1; i++) w = ok(w, scar(i)).world
    const { requests } = ensureOrientation(w, 'portrait')
    expect(requests.map((q) => [q.kind, q.target.key])).toEqual([
      ['background', null],
      ['room_scar', 'scar-1'],
      ['room_scar', 'scar-2'],
      ['room_scar', 'scar-3'],
    ])
    expect(requests[2]!.parent).toEqual(requests[1]!.target)
  })

  it('bounds drawn scars per adventure across rooms', () => {
    let w = newWorld()
    // Pretend earlier rooms used up all but one of the adventure's drawn scars.
    w = patch(w, (x) => {
      const r = currentRoom(x)
      for (let i = 0; i < MAX_DRAWN_SCARS_PER_ADVENTURE - 1; i++) {
        x.rooms[`room-old-${i}`] = { ...JSON.parse(JSON.stringify(r)), id: `room-old-${i}`, background: { ...r.background, scars: [{ id: 'scar-1', description: 'old', editPrompt: 'old', createdTurn: 0, drawn: true }] } }
      }
    })
    expect(scarEditsLeft(w, w.adventure.currentRoomId)).toBe(1)
    const first = ok(w, scar(1))
    expect(imageRequestsOf(first.events)).toHaveLength(1)
    const second = ok(first.world, scar(2))
    expect(eventOf(second.events, 'room_scarred').drawn).toBe(false)
    expect(imageRequestsOf(second.events)).toHaveLength(0)
  })
})

describe('appearance variants (M6)', () => {
  it('stacks drawn variants on the current sprite up to the per-character cap, then text only', () => {
    let { world: w, id } = spawn(newWorld(), { hostile: false, role: 'npc' })
    const keys = ['armoured', 'scarred', 'aged']
    for (const k of keys.slice(0, MAX_DRAWN_VARIANTS_PER_CHARACTER)) w = ok(w, alter(id, k)).world
    const sprite = w.characters[id]!.sprite
    expect(sprite.variants.map((v) => [v.key, v.parentKey, v.drawn])).toEqual([
      ['armoured', null, true],
      ['scarred', 'armoured', true],
      ['aged', 'scarred', true],
    ])
    expect(variantEditsLeft(w, id)).toBe(0)
    const r = ok(w, alter(id, 'disguised'))
    expect(r.outcomes[0]!.status).toBe('clamped')
    expect(imageRequestsOf(r.events)).toHaveLength(0)
    expect(eventOf(r.events, 'appearance_altered')).toMatchObject({ variantKey: 'disguised', drawn: false })
    const after = r.world.characters[id]!.sprite
    expect(after.activeVariant).toBe('aged') // the picture stays as it is
    expect(after.variants.at(-1)).toMatchObject({ key: 'disguised', drawn: false, assetId: null })
  })

  it('first variant is an edit of the base sprite; later ones edit the previous variant', () => {
    const { world, id } = spawn(newWorld(), { hostile: false, role: 'npc' })
    const r = ok(world, [alter(id, 'armoured'), alter(id, 'muddy')])
    const reqs = imageRequestsOf(r.events).filter((q) => q.kind === 'sprite_variant')
    expect(reqs[0]!.parent).toEqual({ owner: 'character', ownerId: id, slot: 'sprite', key: null, orientation: null })
    expect(reqs[1]!.parent).toEqual({ owner: 'character', ownerId: id, slot: 'variant', key: 'armoured', orientation: null })
  })

  it('"base" switches back to the original sprite for free', () => {
    const { world, id } = spawn(newWorld(), { hostile: false, role: 'npc' })
    const w = ok(world, alter(id, 'disguised')).world
    const r = ok(w, { name: 'alter_character_appearance', args: { characterId: id, variantKey: 'Base', description: 'takes off the disguise', editPrompt: '' } })
    expect(r.world.characters[id]!.sprite.activeVariant).toBeNull()
    expect(imageRequestsOf(r.events)).toHaveLength(0)
    expect(eventOf(r.events, 'appearance_altered')).toMatchObject({ variantKey: 'base', drawn: false })
    expect(apply(r.world, { name: 'alter_character_appearance', args: { characterId: id, variantKey: 'base', description: 'x', editPrompt: '' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })

  it('the automatic wounded variant is skipped once the cap is used up', () => {
    let { world: w, id } = spawn(newWorld(), { stats: { maxHp: 12, might: 0, agility: -2, wits: 0, armor: 0, damage: { count: 1, sides: 2 } } })
    for (const k of ['a', 'b', 'c']) w = ok(w, alter(id, k)).world
    const r = ok(w, { name: 'damage', args: { targetId: id, amount: 4, cause: 'a falling beam' } })
    const r2 = ok(r.world, { name: 'damage', args: { targetId: id, amount: 4, cause: 'another beam' } })
    expect(r2.world.characters[id]!.stats.hp).toBeLessThanOrEqual(6)
    expect(r2.world.characters[id]!.sprite.variants.map((v) => v.key)).toEqual(['a', 'b', 'c'])
    expect(imageRequestsOf([...r.events, ...r2.events])).toHaveLength(0)
  })

  it('bounds drawn variants per adventure', () => {
    let w: World = newWorld()
    w = patch(w, (x) => {
      x.characters['char-old'] = {
        ...JSON.parse(JSON.stringify(spawn(newWorld()).world.characters[Object.keys(spawn(newWorld()).world.characters)[0]!]!)),
        id: 'char-old',
        roomId: 'room-elsewhere',
        sprite: {
          prompt: 'x',
          assetId: 'a',
          activeVariant: null,
          variants: Array.from({ length: MAX_DRAWN_VARIANTS_PER_ADVENTURE }, (_, i) => ({ key: `v${i}`, description: '', editPrompt: '', parentKey: null, assetId: null, createdTurn: 0, drawn: true })),
        },
      }
    })
    const { world, id } = spawn(w, { hostile: false, role: 'npc' })
    expect(variantEditsLeft(world, id)).toBe(0)
    expect(eventOf(ok(world, alter(id, 'armoured')).events, 'appearance_altered').drawn).toBe(false)
  })
})

describe('combat additions (M6)', () => {
  it('attack events list their modifiers for the dice log', () => {
    const { world, id } = spawn(newWorld())
    const r = ok(world, { name: 'attack', args: { attackerId: 'player', targetId: id, itemId: itemId(world, 'Short Sword') } })
    const attack = eventOf(r.events, 'attack')
    expect(attack.modifiers).toEqual([
      { source: 'might', value: 1 },
      { source: 'Short Sword', value: 1 },
    ])
    expect(attack.modifiers.reduce((a, m) => a + m.value, 0)).toBe(attack.roll.modifier)
  })

  it('a defeated character keeps the place where they fell while the slot is freed', () => {
    const { world, id } = spawn(newWorld(), { stats: { maxHp: 1, might: -2, agility: -2, wits: 0, armor: 0, damage: { count: 1, sides: 2 } } })
    const slot = world.characters[id]!.slotId
    const r = ok(world, { name: 'damage', args: { targetId: id, amount: 3, cause: 'rocks' } })
    const c = r.world.characters[id]!
    expect(c.status).toBe('defeated')
    expect(c.slotId).toBe(slot)
    expect(currentRoom(r.world).slots.find((s) => s.id === slot)!.characterId).toBeNull()
    // a newcomer can take that slot
    const next = spawn(r.world, { name: 'Second Ghoul', slotId: slot })
    expect(next.world.characters[next.id]!.slotId).toBe(slot)
  })

  it('defend and flee are tools too (free-text combat); they count as the combat action', () => {
    const { world, id } = spawn(newWorld())
    const fight = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    expect(fight.adventure.combat).not.toBeNull()
    const d = apply(fight, [{ name: 'defend', args: {} }, { name: 'flee', args: {} }])
    expect(d.outcomes[0]!.status).toBe('accepted')
    expect(types(d)).toContain('defended')
    expect(d.outcomes[1]).toMatchObject({ status: 'rejected', code: 'not_allowed' })
    expect(apply(newWorld(), { name: 'defend', args: {} }).rejections[0]).toMatchObject({ code: 'not_in_combat' })
  })

  it('a story turn without a combat action passes the turn: the enemies act', () => {
    const { world, id } = spawn(newWorld())
    const fight = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    expect(fight.adventure.combat).not.toBeNull()
    const r = applyCombatPass(fight, OPTS)
    expect(r.rejections).toHaveLength(0)
    expect(types(r)[0]).toBe('combat_passed')
    expect(eventsOf(r.events, 'attack').every((a) => a.attackerId === id)).toBe(true)
    expect(applyCombatPass(newWorld(), OPTS).rejections[0]).toMatchObject({ code: 'not_in_combat' })
  })
})

describe('make_peace (M6)', () => {
  const peace = (id: string) => ({ name: 'make_peace', args: { characterId: id, reason: 'convinced to back off' } })

  it('needs a successful check this turn', () => {
    const { world, id } = spawn(newWorld())
    expect(apply(world, peace(id)).rejections[0]).toMatchObject({ code: 'not_allowed', reason: expect.stringContaining('skill_check') })
  })

  it('a successful skill check records the turn', () => {
    // Trivial DC 5 with wits +1 fails only on a natural 1: find a seed that succeeds.
    for (let seed = 0; seed < 20; seed++) {
      const w = newWorld(`peace-${seed}`)
      const r = ok(w, { name: 'skill_check', args: { intent: 'calm the ghoul', stat: 'wits', difficulty: 'trivial' } })
      const check = eventOf(r.events, 'skill_check')
      expect(r.world.adventure.checkSucceededTurn).toBe(check.success ? w.adventure.turn : null)
      if (check.success) return
    }
    throw new Error('no successful check in 20 seeds')
  })

  it('ends the fight in a truce and lifts trust; bosses refuse', () => {
    const { world, id } = spawn(newWorld())
    let fight = ok(world, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    expect(fight.adventure.combat).not.toBeNull()
    fight = patch(fight, (x) => (x.adventure.checkSucceededTurn = x.adventure.turn))
    const r = ok(fight, peace(id))
    expect(r.world.adventure.combat).toBeNull()
    expect(eventOf(r.events, 'combat_ended').outcome).toBe('truce')
    expect(eventOf(r.events, 'peace_made').characterId).toBe(id)
    const c = r.world.characters[id]!
    expect(c.hostile).toBe(false)
    expect(c.trust).toBe(-40)
    expect(apply(r.world, peace(id)).rejections[0]).toMatchObject({ code: 'not_allowed' })

    const boss = patch(fight, (x) => (x.characters[id]!.role = 'boss'))
    expect(apply(boss, peace(id)).rejections[0]).toMatchObject({ code: 'not_allowed', reason: expect.stringContaining('will not stand down') })
  })

  it('with two enemies, one standing down leaves the fight going and the turn order consistent', () => {
    const a = spawn(newWorld())
    const b = spawn(a.world, { name: 'Second Ghoul' })
    let fight = ok(b.world, { name: 'attack', args: { attackerId: a.id, targetId: 'player' } }).world
    expect(fight.adventure.combat).not.toBeNull()
    expect(fight.adventure.combat!.enemyIds).toEqual([a.id, b.id])
    fight = patch(fight, (x) => (x.adventure.checkSucceededTurn = x.adventure.turn))
    const r = ok(fight, peace(a.id))
    const combat = r.world.adventure.combat!
    expect(combat.enemyIds).toEqual([b.id])
    expect(combat.order.map((o) => o.id).sort()).toEqual([b.id, 'player'].sort())
    expect(combat.order[combat.turnIndex]!.id).toBe('player')
    // the player can still act
    expect(applyPlayerAction(r.world, { kind: 'combat_defend' }, OPTS).rejections).toHaveLength(0)
  })
})
