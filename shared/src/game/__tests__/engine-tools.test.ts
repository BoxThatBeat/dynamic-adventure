import { describe, expect, it } from 'vitest'
import { HOTBAR_SIZE, HOTSPOT_MAX_SIZE, MAX_SCARS_PER_ROOM, applyPlayerAction, currentRoom, outcomeToFunctionResponse, type World } from '../index'
import { OPTS, apply, eventOf, eventsOf, itemId, newWorld, ok, patch, spawn, types } from './fixtures'

function withNorthRoom(world: World = newWorld()): World {
  return ok(world, {
    name: 'create_room',
    args: {
      fromExitId: 'north',
      name: 'Bell Tower',
      description: 'A leaning tower.',
      backgroundPrompt: 'leaning stone bell tower interior',
      exits: [{ id: 'up', label: 'Rickety stairs' }],
    },
  }).world
}

describe('create_room and move', () => {
  it('attaches a room to an unexplored exit with a way back, then moves through it', () => {
    const w0 = newWorld()
    const r = ok(w0, [
      { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Tower', description: 'd', backgroundPrompt: 'b', exits: [{ id: 'up', label: 'stairs' }] } },
      { name: 'move', args: { exitId: 'north' } },
    ])
    const tower = currentRoom(r.world)
    expect(tower.name).toBe('Bell Tower')
    expect(tower.exits.map((e) => e.id)).toEqual(['south', 'up'])
    expect(tower.exits[0]!.targetRoomId).toBe(w0.adventure.currentRoomId)
    expect(r.world.rooms[w0.adventure.currentRoomId]!.exits[0]!.targetRoomId).toBe(tower.id)
    expect(r.world.adventure.previousRoomId).toBe(w0.adventure.currentRoomId)
    expect(r.world.adventure.checkpoint?.roomId).toBe(tower.id)
    expect(types(r)).toEqual(expect.arrayContaining(['room_created', 'image_requested', 'moved', 'checkpoint_taken']))
    expect(r.changed.rooms).toHaveLength(2)
    expect(r.changed.adventure).toBe(true)
    // input is never mutated
    expect(w0.adventure.currentRoomId).not.toBe(tower.id)
  })

  it('rejects illegal moves: unknown exit, unexplored exit, locked exit, during combat', () => {
    const w = newWorld()
    expect(apply(w, { name: 'move', args: { exitId: 'west' } }).rejections[0]).toMatchObject({ code: 'not_found' })
    expect(apply(w, { name: 'move', args: { exitId: 'north' } }).rejections[0]).toMatchObject({ code: 'illegal_move' })
    const linkedLocked = patch(withNorthRoom(w), (x) => {
      const ex = currentRoom(x).exits.find((e) => e.id === 'north')!
      ex.locked = true
    })
    expect(apply(linkedLocked, { name: 'move', args: { exitId: 'north' } }).rejections[0]).toMatchObject({ code: 'illegal_move', reason: expect.stringContaining('locked') })
    const { world: fighting, id } = spawn(withNorthRoom(w))
    const inCombat = ok(fighting, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    expect(inCombat.adventure.combat).not.toBeNull()
    expect(apply(inCombat, { name: 'move', args: { exitId: 'north' } }).rejections[0]).toMatchObject({ code: 'in_combat' })
  })

  it('rejects creating a room from an exit that already leads somewhere', () => {
    const w = withNorthRoom()
    const r = apply(w, { name: 'create_room', args: { fromExitId: 'north', name: 'X', description: '', backgroundPrompt: '', exits: [] } })
    expect(r.rejections[0]).toMatchObject({ code: 'illegal_move' })
    expect(r.world).toEqual(w)
  })

  it('clamps room proposals: exit count, hotspot bounds, bad exit hotspots', () => {
    const r = apply(newWorld(), {
      name: 'create_room',
      args: {
        fromExitId: 'north',
        name: 'Maze',
        description: '',
        backgroundPrompt: 'maze',
        exits: Array.from({ length: 9 }, (_, i) => ({ id: `door-${i}`, label: `Door ${i}` })),
        hotspots: [
          { id: 'big', label: 'Big', kind: 'feature', x: -1, y: 0.5, w: 3, h: 0.2 },
          { id: 'ghost', label: 'Ghost door', kind: 'exit', targetId: 'nowhere', x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
        ],
      },
    })
    expect(r.outcomes[0]!.status).toBe('clamped')
    const room = Object.values(r.world.rooms).find((x) => x.name === 'Maze')!
    expect(room.exits).toHaveLength(6)
    const big = room.hotspots.find((h) => h.id === 'big')!
    // M13: no hotspot wider than HOTSPOT_MAX_SIZE (it would hide its neighbours); kept centred where proposed.
    expect(big.landscape).toEqual({ x: 0.34, y: 0.5, w: HOTSPOT_MAX_SIZE.w, h: 0.2 })
    expect(room.hotspots.find((h) => h.id === 'ghost')!.kind).toBe('feature')
  })
})

describe('characters, speech, trust', () => {
  it('spawns within the act budget and records clamping', () => {
    const r = ok(newWorld(), {
      name: 'spawn_character',
      args: {
        name: 'Ogre King',
        description: 'Huge.',
        spritePrompt: 'ogre',
        role: 'boss',
        hostile: true,
        species: 'ogre',
        personality: 'cruel',
        goal: 'rule',
        stats: { maxHp: 200, might: 8, agility: 1, wits: 0, armor: 5, damage: { count: 3, sides: 10, bonus: 4 } },
        trust: 50,
      },
    })
    expect(r.outcomes[0]!.status).toBe('clamped')
    const c = Object.values(r.world.characters)[0]!
    expect(c.role).toBe('enemy') // bosses only from act 2
    expect(c.stats).toMatchObject({ maxHp: 12, might: 2, armor: 1 })
    expect(c.trust).toBeLessThanOrEqual(-60)
    expect(c.clamped).toBe(true)
    expect(currentRoom(r.world).slots.find((s) => s.id === c.slotId)?.characterId).toBe(c.id)
    expect(r.events.some((e) => e.type === 'image_requested' && e.request.kind === 'sprite' && e.request.transparent)).toBe(true)
    const fields = r.outcomes[0]!.clamps.map((x) => x.field)
    expect(fields).toEqual(expect.arrayContaining(['role', 'stats.maxHp', 'stats.might', 'stats.damage', 'trust']))
  })

  it('rejects spawning when every slot is taken', () => {
    let w = newWorld()
    for (let i = 0; i < 4; i++) w = spawn(w, { hostile: false, role: 'npc' }).world
    const r = apply(w, { name: 'spawn_character', args: { name: 'Fifth', description: '', spritePrompt: '', role: 'npc', hostile: false, species: '', personality: '', goal: '', stats: { maxHp: 5, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } } } })
    expect(r.rejections[0]).toMatchObject({ code: 'capacity' })
  })

  it('speaks with a tone hint, adjusts trust with caps, remembers, dismisses', () => {
    const { world, id } = spawn(newWorld(), { hostile: false, role: 'merchant', trust: 10 })
    const r = ok(world, [
      { name: 'speak', args: { characterId: id, line: 'Welcome, friend.', emotion: 'cheerful' } },
      { name: 'adjust_trust', args: { characterId: id, delta: 45, reason: 'saved my shop' } },
      { name: 'update_character_memory', args: { characterId: id, summary: 'The player saved my shop.' } },
    ])
    const spoke = r.events.find((e) => e.type === 'character_spoke')!
    expect(spoke).toMatchObject({ line: 'Welcome, friend.', toneHint: expect.stringContaining('polite') })
    const trust = r.events.find((e) => e.type === 'trust_changed')!
    expect(trust).toMatchObject({ before: 10, after: 30, requested: 45, tierAfter: 'friendly' })
    expect(r.outcomes[1]!.status).toBe('clamped')
    expect(r.world.characters[id]!.memory).toBe('The player saved my shop.')
    const gone = ok(r.world, { name: 'dismiss_character', args: { characterId: id, reason: 'closing time' } })
    expect(gone.world.characters[id]).toMatchObject({ status: 'departed', roomId: null, slotId: null })
    expect(apply(gone.world, { name: 'speak', args: { characterId: id, line: 'hi' } }).rejections[0]).toMatchObject({ code: 'not_present' })
    expect(apply(gone.world, { name: 'speak', args: { characterId: 'char-99', line: 'hi' } }).rejections[0]).toMatchObject({ code: 'not_found' })
  })
})

describe('items and hotbar', () => {
  it('gives ground items, new items and gifts; M21: never a sale (a price or a trader\'s ware is refused)', () => {
    const w = newWorld()
    const rope = currentRoom(w).groundItems[0]!
    const r = ok(w, { name: 'give_item', args: { itemId: rope.id } })
    expect(r.world.adventure.player.hotbar[3]?.id).toBe(rope.id)
    expect(currentRoom(r.world).groundItems).toHaveLength(0)

    const { world: shop, id } = spawn(r.world, { hostile: false, role: 'merchant', trust: 40, inventory: [{ name: 'Brass Lamp', description: '', class: 'tool', tags: [], spritePrompt: 'lamp', value: 6 }] })
    const lantern = { name: 'Lantern', description: '', class: 'tool', tags: ['light_source'], spritePrompt: 'lantern' }
    const gift = ok(shop, { name: 'give_item', args: { fromCharacterId: id, newItem: lantern } })
    const ev = gift.events.find((e) => e.type === 'item_received')!
    expect(ev).toMatchObject({ pricePaid: 0, from: 'new', slot: 4 })
    expect(gift.world.adventure.player.gold).toBe(10)
    expect(gift.events.some((e) => e.type === 'image_requested' && e.request.kind === 'item_icon')).toBe(true)

    // A price (the pre-M21 way to sell) refuses the whole call: no free item, no gold moved.
    const priced = apply(shop, { name: 'give_item', args: { fromCharacterId: id, price: 10, newItem: lantern } })
    expect(priced.rejections[0]).toMatchObject({ code: 'invalid_args', reason: expect.stringContaining('trade panel') })
    expect(priced.world.adventure).toEqual(shop.adventure)
    // Handing over the trader's own ware would be a sale without the price.
    const ware = shop.characters[id]!.inventory[0]!
    const handed = apply(shop, { name: 'give_item', args: { fromCharacterId: id, itemId: ware.id } })
    expect(handed.rejections[0]).toMatchObject({ code: 'not_allowed', reason: expect.stringContaining('trade panel') })
    expect(handed.world.characters[id]!.inventory).toHaveLength(1)
  })

  it('rejects give_item with neither or both sources', () => {
    const w = newWorld()
    expect(apply(w, { name: 'give_item', args: {} }).rejections[0]).toMatchObject({ code: 'invalid_args' })
    expect(apply(w, { name: 'give_item', args: { itemId: 'item-404' } }).rejections[0]).toMatchObject({ code: 'not_found' })
  })

  it('overflows to the ground when the hotbar is full', () => {
    let w = newWorld()
    const mk = (n: number) => ({ name: 'give_item', args: { newItem: { name: `Pebble ${n}`, description: '', class: 'misc', tags: [], spritePrompt: 'pebble' } } })
    w = ok(w, Array.from({ length: HOTBAR_SIZE - 3 }, (_, i) => mk(i))).world
    expect(w.adventure.player.hotbar.every((s) => s !== null)).toBe(true)
    const r = ok(w, mk(99))
    const ev = r.events.find((e) => e.type === 'item_received')!
    expect(ev).toMatchObject({ overflow: true, slot: null })
    expect(currentRoom(r.world).groundItems.map((i) => i.name)).toContain('Pebble 99')
    // direct pick-up is refused while full
    const pebble = currentRoom(r.world).groundItems.find((i) => i.name === 'Pebble 99')!
    expect(applyPlayerAction(r.world, { kind: 'pick_up', itemId: pebble.id }, OPTS).rejections[0]).toMatchObject({ code: 'capacity' })
  })

  it('takes items (never for payment: M21), and supports drop / pick up / swap as direct actions with no gaps left', () => {
    const w = newWorld()
    const sword = itemId(w, 'Short Sword')
    const { world: shop, id: trader } = spawn(w, { hostile: false, role: 'merchant' })
    // M21: selling is the trade panel's: a payment, or anything handed to a trader, is refused.
    expect(apply(shop, { name: 'take_item', args: { itemId: sword, toCharacterId: trader, payment: 5, reason: 'sold' } }).rejections[0]).toMatchObject({ code: 'invalid_args' })
    expect(apply(shop, { name: 'take_item', args: { itemId: sword, toCharacterId: trader, reason: 'sold' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
    const { world, id } = spawn(w, { hostile: false, role: 'npc' })
    const r = ok(world, { name: 'take_item', args: { itemId: sword, toCharacterId: id, reason: 'a gift' } })
    expect(r.world.characters[id]!.inventory[0]!.id).toBe(sword)
    expect(r.world.adventure.player.gold).toBe(10)
    // The items to the right of the sword moved left (M21).
    expect(r.world.adventure.player.hotbar.slice(0, 3).map((it) => it?.name ?? null)).toEqual(['Torch', 'Healing Draught', null])
    expect(apply(r.world, { name: 'take_item', args: { itemId: sword, reason: 'x' } }).rejections[0]).toMatchObject({ code: 'not_found' })

    const torch = itemId(w, 'Torch')
    const dropped = applyPlayerAction(w, { kind: 'drop', itemId: torch }, OPTS)
    expect(dropped.rejections).toEqual([])
    expect(currentRoom(dropped.world).groundItems.map((i) => i.id)).toContain(torch)
    expect(dropped.world.adventure.player.hotbar.slice(0, 3).map((it) => it?.name ?? null)).toEqual(['Short Sword', 'Healing Draught', null])
    const picked = applyPlayerAction(dropped.world, { kind: 'pick_up', itemId: torch }, OPTS)
    expect(picked.world.adventure.player.hotbar[2]?.id).toBe(torch)
    // Swapping two items works; moving one to an empty slot just puts it last (no gap).
    const swapped = applyPlayerAction(w, { kind: 'swap_slots', from: 0, to: 1 }, OPTS)
    expect(swapped.world.adventure.player.hotbar.slice(0, 2).map((it) => it?.name)).toEqual(['Torch', 'Short Sword'])
    const moved = applyPlayerAction(w, { kind: 'swap_slots', from: 0, to: 7 }, OPTS)
    expect(moved.world.adventure.player.hotbar.slice(0, 4).map((it) => it?.name ?? null)).toEqual(['Torch', 'Healing Draught', 'Short Sword', null])
    expect(moved.world.adventure.player.hotbar[7]).toBeNull()
    expect(applyPlayerAction(w, { kind: 'drop', itemId: 'nope' }, OPTS).rejections[0]).toMatchObject({ code: 'not_found' })
    expect(applyPlayerAction(w, { kind: 'teleport' } as never, OPTS).rejections[0]).toMatchObject({ code: 'invalid_args' })
  })

  it('heals with consumables and removes them when used up', () => {
    const w = patch(newWorld(), (x) => (x.adventure.player.stats.hp = 10))
    const potion = itemId(w, 'Healing Draught')
    const r1 = ok(w, { name: 'use_item', args: { itemId: potion, intent: 'drink', stat: 'wits', difficulty: 'trivial' } })
    expect(r1.world.adventure.player.stats.hp).toBe(15)
    expect(r1.world.adventure.player.hotbar[2]?.attributes.uses).toBe(1)
    const r2 = applyPlayerAction(r1.world, { kind: 'consume', itemId: potion }, OPTS)
    expect(r2.world.adventure.player.stats.hp).toBe(20)
    expect(r2.world.adventure.player.hotbar[2]).toBeNull()
    expect(types(r2)).toContain('item_removed')
  })

  it('opens locked exits with a matching key, and by skill check', () => {
    const w = newWorld()
    const r = ok(w, { name: 'give_item', args: { newItem: { name: 'Cellar Key', description: '', class: 'key', tags: ['metal'], spritePrompt: 'key', unlocksExitId: 'east' } } })
    const key = r.world.adventure.player.hotbar.find((i) => i?.name === 'Cellar Key')!
    expect(key.attributes.keyId).toBe(currentRoom(w).exits.find((e) => e.id === 'east')!.keyId)
    const opened = ok(r.world, { name: 'use_item', args: { itemId: key.id, intent: 'unlock the cellar', stat: 'wits', difficulty: 'easy', targetExitId: 'east' } })
    expect(currentRoom(opened.world).exits.find((e) => e.id === 'east')!.locked).toBe(false)
    expect(opened.rolls).toEqual([])

    // forcing it without a key: some seed succeeds, some fail; both paths consistent
    let successes = 0
    for (let i = 0; i < 20; i++) {
      const res = ok(newWorld(`force-${i}`), { name: 'skill_check', args: { intent: 'force the cellar door', stat: 'might', difficulty: 'medium', targetExitId: 'east' } })
      const open = !currentRoom(res.world).exits.find((e) => e.id === 'east')!.locked
      expect(open).toBe(eventOf(res.events, 'skill_check').success)
      if (open) successes++
    }
    expect(successes).toBeGreaterThan(0)
    expect(successes).toBeLessThan(20)
  })

  it('rolls open-ended use against item tags', () => {
    const w = newWorld()
    const sword = itemId(w, 'Short Sword')
    const torch = itemId(w, 'Torch')
    const r = ok(w, [
      { name: 'use_item', args: { itemId: sword, intent: 'cut the rope bridge', stat: 'might', difficulty: 'medium', helpfulTags: ['sharp'] } },
      { name: 'use_item', args: { itemId: torch, intent: 'cut the rope bridge', stat: 'might', difficulty: 'medium', helpfulTags: ['sharp'], hinderingTags: ['wood'] } },
    ])
    const [a, b] = eventsOf(r.events, 'skill_check')
    expect(a!.modifiers).toEqual([{ source: 'might', value: 1 }, { source: 'Short Sword: sharp', value: 2 }])
    expect(b!.modifiers.map((m) => m.value)).toEqual([1, -3, -2])
    expect(a!.dc).toBe(12)
    expect(a!.roll.total).toBe(a!.roll.dice[0]! + 3)
    expect(r.rolls).toHaveLength(2)
  })

  it('clamps failure damage and breaks fragile items on bad failures', () => {
    // find a seed where the check fails badly
    for (let i = 0; i < 50; i++) {
      const w = ok(newWorld(`fragile-${i}`), { name: 'give_item', args: { newItem: { name: 'Glass Lens', description: '', class: 'tool', tags: ['fragile'], spritePrompt: 'lens' } } }).world
      const lens = itemId(w, 'Glass Lens')
      const r = ok(w, { name: 'use_item', args: { itemId: lens, intent: 'focus sunlight', stat: 'wits', difficulty: 'very_hard', failureDamage: 50 } })
      if (eventOf(r.events, 'skill_check').margin > -5) continue
      expect(r.outcomes[0]!.status).toBe('clamped')
      expect(r.world.adventure.player.stats.hp).toBe(20 - 4)
      expect(r.world.adventure.player.hotbar.some((it) => it?.id === lens)).toBe(false)
      expect(r.events.find((e) => e.type === 'item_removed')).toMatchObject({ cause: 'broken' })
      return
    }
    throw new Error('no seed produced a bad failure')
  })

  it('crafts two hotbar items into a clamped result', () => {
    const w = newWorld()
    const torch = itemId(w, 'Torch')
    const sword = itemId(w, 'Short Sword')
    const r = ok(w, {
      name: 'craft_item',
      args: { itemIdA: torch, itemIdB: sword, result: { name: 'Flaming Sword', description: 'Hot.', class: 'weapon', tags: ['sharp', 'fire'], spritePrompt: 'flaming sword', damage: { count: 2, sides: 10, bonus: 3 } } },
    })
    expect(r.outcomes[0]!.status).toBe('clamped')
    const crafted = r.events.find((e) => e.type === 'item_crafted')!
    expect(crafted).toMatchObject({ pairKey: 'short-sword__torch' })
    expect(r.world.adventure.player.hotbar[0]?.name).toBe('Flaming Sword')
    expect(r.world.adventure.player.hotbar[0]?.attributes.damage).toEqual({ count: 1, sides: 8, bonus: 0 })
    // M21: the slot the second ingredient left is filled from the right.
    expect(r.world.adventure.player.hotbar[1]?.name).toBe('Healing Draught')
    expect(r.world.adventure.player.hotbar[2]).toBeNull()
    expect(apply(w, { name: 'craft_item', args: { itemIdA: torch, itemIdB: torch, result: { name: 'x', description: '', class: 'misc', tags: [], spritePrompt: '' } } }).rejections[0]).toMatchObject({ code: 'invalid_args' })
    const direct = applyPlayerAction(w, { kind: 'craft', itemIdA: sword, itemIdB: torch, result: { name: 'Flaming Sword', description: '', class: 'weapon', tags: [], spritePrompt: 'x' } }, OPTS)
    expect(direct.rejections).toEqual([])
  })
})

describe('damage, heal, scars, appearance', () => {
  it('clamps environmental damage and heals', () => {
    const r = ok(newWorld(), [
      { name: 'damage', args: { targetId: 'player', amount: 40, cause: 'falling bell' } },
      { name: 'heal', args: { targetId: 'player', amount: 40, source: 'rest' } },
    ])
    expect(r.outcomes.map((o) => o.status)).toEqual(['clamped', 'clamped'])
    expect(r.events.find((e) => e.type === 'damaged')).toMatchObject({ amount: 4, hpAfter: 16 })
    expect(r.events.find((e) => e.type === 'healed')).toMatchObject({ amount: 4, hpAfter: 20 })
    expect(apply(newWorld(), { name: 'damage', args: { targetId: 'player', amount: -3, cause: 'x' } }).rejections[0]).toMatchObject({ code: 'invalid_args' })
  })

  it('scars the room up to a limit', () => {
    let w = newWorld()
    for (let i = 0; i < MAX_SCARS_PER_ROOM; i++) {
      w = ok(w, { name: 'scar_room', args: { description: `scorch ${i}`, editPrompt: `add scorch mark ${i}` } }).world
    }
    expect(currentRoom(w).background.scars).toHaveLength(MAX_SCARS_PER_ROOM)
    expect(apply(w, { name: 'scar_room', args: { description: 'more', editPrompt: 'more' } }).rejections[0]).toMatchObject({ code: 'capacity' })
  })

  it('adds stacked sprite variants with unique keys', () => {
    const { world, id } = spawn(newWorld(), { hostile: false, role: 'npc' })
    const r = ok(world, [
      { name: 'alter_character_appearance', args: { characterId: id, variantKey: 'Armoured', description: 'dons armour', editPrompt: 'add plate armour' } },
      { name: 'alter_character_appearance', args: { characterId: id, variantKey: 'armoured', description: 'more armour', editPrompt: 'add helmet' } },
    ])
    const sprite = r.world.characters[id]!.sprite
    expect(sprite.variants.map((v) => [v.key, v.parentKey])).toEqual([
      ['armoured', null],
      ['armoured-2', 'armoured'],
    ])
    expect(sprite.activeVariant).toBe('armoured-2')
    const reqs = r.events.flatMap((e) => (e.type === 'image_requested' ? [e.request] : []))
    expect(reqs[1]!.parent).toEqual({ owner: 'character', ownerId: id, slot: 'variant', key: 'armoured', orientation: null })
  })
})

describe('batch semantics', () => {
  it('reports unknown tools and invalid args without affecting other calls', () => {
    const r = apply(newWorld(), [
      { name: 'fly', args: {} },
      { name: 'adjust_tension', args: { delta: 'lots' } },
      { name: 'adjust_tension', args: { delta: 25, reason: 'storm' } },
    ])
    expect(r.outcomes.map((o) => o.code)).toEqual(['unknown_tool', 'invalid_args', null])
    expect(r.outcomes[2]!.status).toBe('clamped')
    expect(r.world.adventure.tension).toBe(20)
    expect(r.outcomes[2]!.eventIndices.map((i) => r.events[i]!.type)).toEqual(['tension_changed'])
  })

  it('rejects everything once the adventure has ended', () => {
    const w = patch(newWorld(), (x) => (x.adventure.status = 'ended'))
    expect(apply(w, { name: 'adjust_tension', args: { delta: 1, reason: 'x' } }).rejections[0]).toMatchObject({ code: 'adventure_over' })
  })
})

describe('outcomeToFunctionResponse', () => {
  it('summarises outcomes for the model, with new ids and without image noise', () => {
    const r = apply(newWorld(), [
      { name: 'create_room', args: { fromExitId: 'north', name: 'Tower', description: '', backgroundPrompt: 'tower', exits: [] } },
      { name: 'move', args: { exitId: 'west' } },
    ])
    const first = outcomeToFunctionResponse(r.outcomes[0]!, r.events)
    expect(first).toMatchObject({ status: 'accepted', roomId: expect.stringMatching(/^room-\d+-tower$/) })
    expect((first.events as string[]).some((s) => s.includes('Tower'))).toBe(true)
    expect((first.events as string[]).some((s) => s.startsWith('Paint'))).toBe(false)
    expect(outcomeToFunctionResponse(r.outcomes[1]!, r.events)).toMatchObject({ status: 'rejected', reason: expect.stringContaining('west') })
  })
})
