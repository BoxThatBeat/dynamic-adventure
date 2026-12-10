import { describe, expect, it } from 'vitest'
import {
  ACT_BUDGETS,
  AdventureSchema,
  HANDS_FULL,
  HOTBAR_SIZE,
  PlayerSchema,
  WEAR_SLOTS,
  WORN_MAX,
  applyPlayerAction,
  carriedItems,
  clampItem,
  effectiveStats,
  equipRefusal,
  gateMet,
  playerDefense,
  slotFor,
  toolDeclarations,
  tradeOffer,
  unequipRefusal,
  wearLine,
  wearPoints,
  wornBonus,
  type Clamp,
  type Gate,
  type Item,
  type ItemProposal,
  type Resolution,
  type World,
} from '../index'
import { OPTS, apply, eventOf, eventsOf, newWorld, ok, patch, spawn } from './fixtures'

/**
 * M22: wearable equipment. Items of the classes armor / clothing / accessory carry one body slot
 * and bonuses (clamped to the act's wear budget); the player puts them on and takes them off with
 * code-only actions (equip / unequip through applyPlayerAction); effectiveStats is the one place
 * the bonuses are added, and combat, checks, defence, healing and notices all read it.
 */

const CAP: ItemProposal = { name: 'Leather Cap', description: 'Boiled leather.', class: 'armor', tags: ['cloth'], spritePrompt: 'cap', slot: 'head', armor: 1 }
const HAT: ItemProposal = { name: 'Felt Hat', description: 'Keeps the mind clear.', class: 'clothing', tags: ['cloth'], spritePrompt: 'hat', slot: 'head', witsBonus: 1 }
const RING: ItemProposal = { name: 'Copper Ring', description: 'Warm.', class: 'accessory', tags: ['metal'], spritePrompt: 'ring', slot: 'fingers', maxHpBonus: 2 }
const BRACERS: ItemProposal = { name: 'Iron Bracers', description: 'Heavy.', class: 'armor', tags: ['metal'], spritePrompt: 'bracers', mightBonus: 1 }

/** Give the player new items (the storyteller's give_item), returning the world and the ids by name. */
function give(world: World, ...items: ItemProposal[]): { world: World; ids: Record<string, string> } {
  const r = ok(
    world,
    items.map((newItem) => ({ name: 'give_item', args: { newItem } })),
  )
  const ids = Object.fromEntries(eventsOf(r.events, 'item_received').map((e) => [e.item.name, e.item.id]))
  return { world: r.world, ids }
}

const act = (world: World, action: Parameters<typeof applyPlayerAction>[1]) => applyPlayerAction(world, action, OPTS)
const hotbarNames = (w: World) => w.adventure.player.hotbar.map((it) => it?.name ?? null)
const wornName = (w: World, slot: (typeof WEAR_SLOTS)[number]) => w.adventure.player.equipment?.[slot]?.name ?? null
const noStory = (r: Resolution) => expect(eventsOf(r.events, 'player_changed').filter((e) => e.kind === 'story')).toEqual([])

function clampedItem(p: ItemProposal, act: 1 | 2 | 3 = 1): { item: Item; clamps: Pick<Clamp, 'field' | 'requested' | 'applied'>[] } {
  const clamps: Pick<Clamp, 'field' | 'requested' | 'applied'>[] = []
  const item = clampItem(p, { id: 'item-1-x', act, turn: 0, origin: 'world', keyId: null }, (field, requested, applied) => clamps.push({ field, requested, applied }))
  return { item, clamps }
}

describe('slots (wear.ts slotFor) and clamping (budgets.ts)', () => {
  it('reads the slot from the head noun of the name, then the description, then the class', () => {
    expect(slotFor({ name: 'Leather Cap', class: 'armor' })).toBe('head')
    expect(slotFor({ name: 'Ring Mail', class: 'armor' })).toBe('chest')
    expect(slotFor({ name: 'Boots of the Ranger', class: 'clothing' })).toBe('feet')
    expect(slotFor({ name: 'Helm of the Ring Lord', class: 'armor' })).toBe('head')
    expect(slotFor({ name: 'Plate Gauntlets', class: 'armor' })).toBe('hands')
    expect(slotFor({ name: 'Silver Signet', class: 'accessory' })).toBe('fingers')
    expect(slotFor({ name: 'Wide Belt', class: 'accessory' })).toBe('legs')
    expect(slotFor({ name: 'Moon Charm', description: 'Worn on a cord as a pendant.', class: 'accessory' })).toBe('chest')
    expect(slotFor({ name: 'Lucky Charm', class: 'accessory' })).toBe('fingers')
    expect(slotFor({ name: 'Old Finery', class: 'clothing' })).toBe('chest')
    expect(slotFor({ name: 'Scale Thing', class: 'armor' })).toBe('chest')
    // Deterministic: the same words always give the same slot.
    expect(slotFor({ name: 'Shadow Hood', class: 'clothing' })).toBe(slotFor({ name: 'Shadow Hood', class: 'clothing' }))
  })

  it('every wearable gets exactly one slot (the proposed one, else an assigned one); nothing else gets one', () => {
    expect(clampedItem(CAP).item.wear).toEqual({ slot: 'head', armor: 1, might: 0, agility: 0, wits: 0, maxHp: 0 })
    expect(clampedItem({ ...BRACERS }).item.wear?.slot).toBe('hands')
    for (const cls of ['armor', 'clothing', 'accessory'] as const) {
      const { item } = clampedItem({ name: 'Thing', description: '', class: cls, tags: [], spritePrompt: 'thing' })
      expect(WEAR_SLOTS).toContain(item.wear?.slot)
    }
    const sword = clampedItem({ name: 'Sword', description: '', class: 'weapon', tags: [], spritePrompt: 'x', slot: 'hands', mightBonus: 2 })
    expect(sword.item.wear).toBeUndefined()
    expect(sword.clamps).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'slot', applied: null }), expect.objectContaining({ field: 'mightBonus', applied: 0 })]))
    expect(sword.item.clamped).toBe(true)
  })

  it('armour described as a tool or misc item becomes worn armour (a slot, its armour while worn)', () => {
    const { item, clamps } = clampedItem({ name: 'Wooden Shield', description: '', class: 'tool', tags: ['wood', 'armor'], spritePrompt: 'shield', armor: 1 })
    expect(item).toMatchObject({ class: 'armor', wear: { slot: 'hands', armor: 1 }, attributes: { armor: 0 } })
    expect(clamps).toContainEqual({ field: 'class', requested: 'tool', applied: 'armor' })
    // Carried armour without the tag stays carried armour.
    expect(clampedItem({ name: 'Iron Pot', description: '', class: 'tool', tags: ['metal'], spritePrompt: 'pot', armor: 1 }).item).toMatchObject({ attributes: { armor: 1 } })
  })

  it('clamps every bonus to the act and the total to the act points (max health gives way first, armour last)', () => {
    const greedy: ItemProposal = { name: 'Crown', description: '', class: 'accessory', tags: [], spritePrompt: 'crown', slot: 'head', armor: 9, mightBonus: 9, agilityBonus: 9, witsBonus: 9, maxHpBonus: 99 }
    for (const a of [1, 2, 3] as const) {
      const b = ACT_BUDGETS[a].wear
      const { item } = clampedItem(greedy, a)
      const w = item.wear!
      expect(w.armor).toBeLessThanOrEqual(b.armorMax)
      for (const k of ['might', 'agility', 'wits'] as const) expect(w[k]).toBeLessThanOrEqual(b.statMax)
      expect(w.maxHp).toBeLessThanOrEqual(b.maxHpMax)
      expect(wearPoints(w)).toBeLessThanOrEqual(b.pointsMax)
      expect(item.clamped).toBe(true)
    }
    // Act 1 (2 points): armour 1 and might 1 survive, the rest give way.
    expect(clampedItem(greedy, 1).item.wear).toEqual({ slot: 'head', armor: 1, might: 1, agility: 0, wits: 0, maxHp: 0 })
    // Negative bonuses are not a thing.
    expect(clampedItem({ ...HAT, witsBonus: -3 }).item.wear?.wits).toBe(0)
    // Worn things are never used up.
    const { item } = clampedItem({ ...CAP, singleUse: true })
    expect(item.attributes.uses).toBeNull()
  })

  it('the tool and structured-output schemas stay flat (no unions) and offer the slot list', () => {
    const give = toolDeclarations(['give_item'])[0]!
    const json = JSON.stringify(give.parameters)
    expect(json).not.toMatch(/anyOf|oneOf|allOf/)
    expect(json).toContain('"slot"')
    expect(json).toContain('"fingers"')
    expect(json).toContain('"maxHpBonus"')
  })
})

describe('putting on and taking off (equipment.ts, applyPlayerAction)', () => {
  it('Equip moves a hotbar wearable onto its slot (the hotbar closes the gap), announces the bonus; no story turn', () => {
    const { world, ids } = give(newWorld(), CAP)
    expect(hotbarNames(world)).toEqual(['Short Sword', 'Torch', 'Healing Draught', 'Leather Cap', null, null, null, null])
    const r = act(world, { kind: 'equip', itemId: ids['Leather Cap']! })
    expect(r.rejections).toEqual([])
    expect(wornName(r.world, 'head')).toBe('Leather Cap')
    expect(hotbarNames(r.world)).toEqual(['Short Sword', 'Torch', 'Healing Draught', null, null, null, null, null])
    expect(eventOf(r.events, 'item_worn')).toMatchObject({ change: 'equipped', slot: 'head', itemName: 'Leather Cap', swappedItemId: null })
    expect(eventOf(r.events, 'player_changed')).toMatchObject({ stat: 'armor', before: 0, after: 1, delta: 1, kind: 'equipment', cause: 'put on Leather Cap' })
    expect(r.world.adventure.turn).toBe(world.adventure.turn)
    expect(r.world.adventure.player.stats.armor).toBe(0) // the player's own number is untouched
    expect(effectiveStats(r.world.adventure.player).armor).toBe(1)
    noStory(r)
  })

  it('into an occupied slot it swaps: the old item goes back to the hotbar in the same step, even when the hotbar is full', () => {
    let { world, ids } = give(newWorld(), CAP, HAT)
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    // Fill every free slot: the hat is one of the eight.
    world = patch(world, (w) => {
      const filler = w.adventure.player.hotbar.find((it) => it?.name === 'Torch')!
      w.adventure.player.hotbar = w.adventure.player.hotbar.map((it, i) => it ?? { ...filler, id: `item-9${i}-stone`, name: `Stone ${i}` })
    })
    expect(world.adventure.player.hotbar.every((it) => it !== null)).toBe(true)
    const r = act(world, { kind: 'equip', itemId: ids['Felt Hat']! })
    expect(r.rejections).toEqual([])
    expect(wornName(r.world, 'head')).toBe('Felt Hat')
    expect(hotbarNames(r.world)).toContain('Leather Cap')
    expect(r.world.adventure.player.hotbar.filter(Boolean)).toHaveLength(HOTBAR_SIZE)
    expect(eventOf(r.events, 'item_worn')).toMatchObject({ change: 'equipped', itemName: 'Felt Hat', swappedItemName: 'Leather Cap' })
    const changes = eventsOf(r.events, 'player_changed')
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stat: 'armor', delta: -1, kind: 'equipment' }),
        expect.objectContaining({ stat: 'wits', delta: 1, kind: 'equipment', cause: 'put on Felt Hat instead of Leather Cap' }),
      ]),
    )
    noStory(r)
  })

  it('Remove puts the item back into the first free hotbar slot; refused with HANDS_FULL when the hotbar is full, and on an empty slot', () => {
    let { world, ids } = give(newWorld(), CAP)
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    const r = act(world, { kind: 'unequip', slot: 'head' })
    expect(r.rejections).toEqual([])
    expect(wornName(r.world, 'head')).toBeNull()
    expect(hotbarNames(r.world)[3]).toBe('Leather Cap')
    expect(eventOf(r.events, 'item_worn')).toMatchObject({ change: 'removed', slot: 'head' })
    expect(eventOf(r.events, 'player_changed')).toMatchObject({ stat: 'armor', delta: -1, cause: 'took off Leather Cap' })

    const full = patch(world, (w) => {
      const filler = w.adventure.player.hotbar[1]!
      w.adventure.player.hotbar = w.adventure.player.hotbar.map((it, i) => it ?? { ...filler, id: `item-9${i}-stone`, name: `Stone ${i}` })
    })
    expect(unequipRefusal(full.adventure.player, 'head')).toBe(HANDS_FULL)
    const refused = act(full, { kind: 'unequip', slot: 'head' })
    expect(refused.outcomes[0]).toMatchObject({ status: 'rejected', code: 'capacity', reason: HANDS_FULL })
    expect(refused.world.adventure.player.equipment?.head?.name).toBe('Leather Cap')

    expect(act(world, { kind: 'unequip', slot: 'feet' }).outcomes[0]).toMatchObject({ status: 'rejected', code: 'not_found' })
  })

  it('refuses to put on what is not wearable or not in the hotbar', () => {
    const world = newWorld()
    const sword = world.adventure.player.hotbar[0]!
    expect(equipRefusal(sword)).toMatch(/not something you can wear/)
    expect(act(world, { kind: 'equip', itemId: sword.id }).outcomes[0]).toMatchObject({ status: 'rejected', code: 'not_allowed' })
    expect(act(world, { kind: 'equip', itemId: 'item-99-nothing' }).outcomes[0]).toMatchObject({ status: 'rejected', code: 'not_found' })
  })

  it('writes its own log line (code, not the storyteller)', () => {
    let { world, ids } = give(newWorld(), CAP)
    expect(wearLine({ kind: 'equip', itemId: ids['Leather Cap']! }, world)).toBe('Put on Leather Cap')
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    expect(wearLine({ kind: 'unequip', slot: 'head' }, world)).toBe('Take off Leather Cap')
  })
})

describe('max health while worn', () => {
  it('raises the maximum but not health (no free healing); healing fills up to it; taking it off caps health, announced', () => {
    let { world, ids } = give(newWorld(), RING)
    const on = act(world, { kind: 'equip', itemId: ids['Copper Ring']! })
    expect(eventOf(on.events, 'player_changed')).toMatchObject({ stat: 'maxHp', before: 20, after: 22, kind: 'equipment' })
    expect(effectiveStats(on.world.adventure.player)).toMatchObject({ hp: 20, maxHp: 22 })
    expect(on.world.adventure.player.stats.maxHp).toBe(20)
    world = on.world
    // A heal now reaches the higher maximum.
    const healed = ok(world, { name: 'heal', args: { targetId: 'player', amount: 6, source: 'a short rest' } })
    expect(healed.world.adventure.player.stats.hp).toBe(22)
    // Taking the ring off: max health back to 20, health capped at it, both announced, the audit quiet.
    const off = act(healed.world, { kind: 'unequip', slot: 'fingers' })
    expect(off.rejections).toEqual([])
    expect(off.world.adventure.player.stats.hp).toBe(20)
    const changes = eventsOf(off.events, 'player_changed')
    expect(changes).toEqual([
      expect.objectContaining({ stat: 'maxHp', before: 22, after: 20, delta: -2, kind: 'equipment', cause: 'took off Copper Ring' }),
      expect.objectContaining({ stat: 'hp', before: 22, after: 20, delta: -2, kind: 'equipment', cause: 'took off Copper Ring' }),
    ])
    noStory(off)
  })

  it('taking it off below the new maximum leaves health alone; equip/remove cannot heal', () => {
    let { world } = give(newWorld(), RING)
    world = patch(world, (w) => (w.adventure.player.stats.hp = 7))
    for (let i = 0; i < 3; i++) {
      world = act(world, { kind: 'equip', itemId: world.adventure.player.hotbar.find((it) => it?.name === 'Copper Ring')!.id }).world
      world = act(world, { kind: 'unequip', slot: 'fingers' }).world
    }
    expect(world.adventure.player.stats.hp).toBe(7)
  })

  it('growth caps count the player’s own max health; the notice shows the numbers as they have them', () => {
    let { world, ids } = give(newWorld(), RING)
    world = act(world, { kind: 'equip', itemId: ids['Copper Ring']! }).world
    const r = ok(world, { name: 'improve_player', args: { stat: 'maxHp', reason: 'the spring’s blessing' } })
    expect(r.world.adventure.player.stats.maxHp).toBe(24)
    expect(effectiveStats(r.world.adventure.player).maxHp).toBe(26)
    expect(eventsOf(r.events, 'player_changed').find((e) => e.stat === 'maxHp')).toMatchObject({ before: 22, after: 26, delta: 4, kind: 'growth' })
    noStory(r)
  })

  it('waking after a fall restores health against the worn maximum', () => {
    let { world, ids } = give(newWorld(), RING)
    world = act(world, { kind: 'equip', itemId: ids['Copper Ring']! }).world
    world = patch(world, (w) => (w.adventure.checkpoint = { ...w.adventure.checkpoint!, playerHp: 22 }))
    const r = ok(world, { name: 'damage', args: { targetId: 'player', amount: 4, cause: 'a fall' } })
    const down = patch(r.world, (w) => (w.adventure.player.stats.hp = 1))
    const dead = apply(down, { name: 'damage', args: { targetId: 'player', amount: 4, cause: 'a fall' } })
    expect(eventOf(dead.events, 'checkpoint_restored').hp).toBe(22)
    noStory(dead)
  })
})

describe('effective stats in the rules (one function: wear.ts effectiveStats)', () => {
  it('worn might adds to attacks, worn armour and agility to defence, worn wits to checks', () => {
    let { world, ids } = give(newWorld(), BRACERS, CAP, HAT)
    world = act(world, { kind: 'equip', itemId: ids['Iron Bracers']! }).world
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    expect(playerDefense(world)).toBe(10 + 0 + 1 + 1) // base + armour (cap) + agility

    // Attack: might 1 own + 1 worn.
    const { world: w2, id } = spawn(world)
    const fight = ok(w2, { name: 'attack', args: { attackerId: 'player', targetId: id } })
    const blow = eventsOf(fight.events, 'attack').find((e) => e.attackerId === 'player')!
    expect(blow.modifiers).toContainEqual({ source: 'might', value: 2 })
    const enemyBlows = eventsOf(fight.events, 'attack').filter((e) => e.targetId === 'player')
    for (const e of enemyBlows) expect(e.defense).toBe(12)

    // A wits check with the hat on (swapping off the cap).
    const hatted = act(world, { kind: 'equip', itemId: ids['Felt Hat']! }).world
    const check = ok(hatted, { name: 'skill_check', args: { intent: 'read the runes', stat: 'wits', difficulty: 'easy' } })
    expect(eventOf(check.events, 'skill_check').modifiers).toContainEqual({ source: 'wits', value: 2 })
  })

  it('caps everything worn together at WORN_MAX, whatever the act', () => {
    const big = { slot: 'head' as const, armor: 3, might: 2, agility: 2, wits: 2, maxHp: 6 }
    const item = (slot: (typeof WEAR_SLOTS)[number]) => ({ ...clampedItem(CAP).item, id: `item-1-${slot}`, wear: { ...big, slot } })
    const player = PlayerSchema.parse({
      ...newWorld().adventure.player,
      equipment: Object.fromEntries(WEAR_SLOTS.map((s) => [s, item(s)])),
    })
    expect(wornBonus(player)).toEqual({ ...WORN_MAX })
    expect(effectiveStats(player)).toMatchObject({ armor: WORN_MAX.armor, might: 1 + WORN_MAX.might, maxHp: 20 + WORN_MAX.maxHp })
  })

  it('equipping in a fight is free: it does not use the player’s combat turn', () => {
    const { world: given, ids } = give(newWorld(), CAP)
    const { world: w2, id } = spawn(given)
    // The ghoul ambushes the player: a fight is on and it is the player's turn.
    const world = ok(w2, { name: 'attack', args: { attackerId: id, targetId: 'player' } }).world
    expect(world.adventure.combat).not.toBeNull()
    const r = act(world, { kind: 'equip', itemId: ids['Leather Cap']! })
    expect(r.rejections).toEqual([])
    expect(eventsOf(r.events, 'attack')).toEqual([])
    expect(r.world.adventure.combat).toEqual(world.adventure.combat)
    // …and the player can still act this round.
    expect(act(r.world, { kind: 'combat_defend' }).rejections).toEqual([])
  })
})

describe('worn things belong to the player alone', () => {
  it('the storyteller cannot take, use or give away what is worn; it is not offered for sale or dropped', () => {
    let { world, ids } = give(newWorld(), CAP)
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    const capId = ids['Leather Cap']!
    for (const call of [
      { name: 'take_item', args: { itemId: capId, reason: 'stolen' } },
      { name: 'use_item', args: { itemId: capId, intent: 'wave it', stat: 'wits', difficulty: 'easy' } },
    ]) {
      const r = apply(world, call)
      expect(r.outcomes[0]).toMatchObject({ status: 'rejected', code: 'not_allowed' })
      expect(r.outcomes[0]!.reason).toMatch(/is worn; only the player can take it off/)
    }
    expect(act(world, { kind: 'drop', itemId: capId }).outcomes[0]).toMatchObject({ status: 'rejected' })
    const { world: w2, id } = spawn(world, { hostile: false, role: 'merchant', name: 'Tamsin', trust: 0 })
    expect(tradeOffer(w2, w2.characters[id]!).sellable.map((r) => r.item.name)).not.toContain('Leather Cap')
    // A gift with the same id as a worn item gets a fresh id.
    expect(carriedItems(world.adventure.player).filter((it) => it.id === capId)).toHaveLength(1)
  })

  it('a quest step "has the item" is met while it is worn', () => {
    let { world, ids } = give(newWorld(), CAP)
    world = act(world, { kind: 'equip', itemId: ids['Leather Cap']! }).world
    const gate: Gate = { id: 'g1', type: 'has_item', label: 'Find a cap', item: { kind: 'item', name: 'Leather Cap', id: ids['Leather Cap']! }, room: null, character: null, level: null, state: 'open', doneTurn: null }
    expect(gateMet(world, gate)).toBe(true)
  })
})

describe('old saves', () => {
  it('a save from before M22 (no equipment, items without wear) loads with nothing worn and the same numbers', () => {
    const world = newWorld()
    const raw = JSON.parse(JSON.stringify(world.adventure)) as Record<string, unknown>
    const player = raw.player as Record<string, unknown>
    delete player.equipment
    const adv = AdventureSchema.parse(raw)
    expect(adv.player.equipment).toBeUndefined()
    expect(adv.player.hotbar.every((it) => it === null || it.wear === undefined)).toBe(true)
    expect(effectiveStats(adv.player)).toEqual(adv.player.stats)
    expect(wornBonus(adv.player)).toEqual({ armor: 0, might: 0, agility: 0, wits: 0, maxHp: 0 })
    // …and can put something on (equipment is created then).
    const { world: w2, ids } = give({ ...world, adventure: adv }, CAP)
    const r = act(w2, { kind: 'equip', itemId: ids['Leather Cap']! })
    expect(r.world.adventure.player.equipment).toEqual({ head: expect.objectContaining({ name: 'Leather Cap' }), chest: null, hands: null, fingers: null, legs: null, feet: null })
    // The saved shape parses back.
    expect(AdventureSchema.parse(JSON.parse(JSON.stringify(r.world.adventure))).player.equipment?.head?.wear?.slot).toBe('head')
  })

  it('carried armour on an old (slotless) item still counts from the hotbar', () => {
    const world = patch(newWorld(), (w) => {
      w.adventure.player.hotbar[1]!.attributes.armor = 2
    })
    expect(playerDefense(world)).toBe(10 + 0 + 1 + 2)
  })
})
