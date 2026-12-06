import { describe, expect, it } from 'vitest'
import {
  ACT_BUDGETS,
  RECIPE_VERSION,
  applyPlayerAction,
  assertFirestoreSafe,
  averageDamage,
  cacheableProposal,
  cloneJson,
  imageRequestsOf,
  newRecipe,
  recipePairKey,
  usableRecipe,
  itemUseText,
  type Act,
  type ItemProposal,
  type World,
} from '../index'
import { CraftItemsRequestSchema, TurnViaSchema } from '../../api'
import { OPTS, itemId, newWorld, ok, spawn } from './fixtures'

/** An over-the-top proposal, as a model might cache it while the story is in act 3. */
const MIGHTY: ItemProposal = {
  name: 'Thunder Spear',
  description: 'A spear wrapped in crackling wire.',
  class: 'weapon',
  tags: ['sharp', 'electric', 'metal'],
  spritePrompt: 'a spear wrapped in crackling copper wire',
  damage: { count: 3, sides: 12, bonus: 6 },
  attackBonus: 9,
  value: 999,
  heal: 5,
  unlocksExitId: 'east',
}

function inAct(world: World, act: Act): World {
  const w = cloneJson(world)
  w.adventure.act = act
  return w
}

describe('recipe keys (M5)', () => {
  it('are symmetric: A+B = B+A', () => {
    expect(recipePairKey('Torch', 'Coil of Rope')).toBe(recipePairKey('Coil of Rope', 'Torch'))
    expect(recipePairKey('Torch', 'Coil of Rope')).toBe('coil-of-rope__torch')
  })

  it('ignore case, spacing and punctuation so the same names meet', () => {
    expect(recipePairKey('  coil of  ROPE!', 'torch')).toBe(recipePairKey('Coil of Rope', 'Torch'))
    expect(recipePairKey('Rusty Hook', 'Coil of Rope')).not.toBe(recipePairKey('Rusty Hook', 'Coil of Rope 2'))
  })
})

describe('cached recipes and act budgets (M5)', () => {
  it('stores the proposal unclamped but without adventure-specific exit keys', () => {
    const r = newRecipe('Torch', 'Short Sword', { result: MIGHTY }, 'llm', 5)
    expect(r).toMatchObject({ pairKey: 'short-sword__torch', inputs: ['Short Sword', 'Torch'], refusal: null, version: RECIPE_VERSION, uses: 0 })
    expect(r.result).toMatchObject({ damage: { count: 3, sides: 12, bonus: 6 }, attackBonus: 9, value: 999 })
    expect(r.result).not.toHaveProperty('unlocksExitId')
    assertFirestoreSafe(r)
    expect(usableRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r)
  })

  it('clamps the same cached recipe to each act budget on use (no act-3 item in act 1)', () => {
    const recipe = newRecipe('Torch', 'Short Sword', { result: MIGHTY }, 'llm', 5)
    const frozen = JSON.stringify(recipe)
    const base = newWorld()
    const results = ([1, 2, 3] as Act[]).map((act) => {
      const w = inAct(base, act)
      const res = applyPlayerAction(w, { kind: 'craft', itemIdA: itemId(w, 'Torch'), itemIdB: itemId(w, 'Short Sword'), result: recipe.result! }, OPTS)
      expect(res.outcomes[0]!.status).toBe('clamped')
      const crafted = res.events.find((e) => e.type === 'item_crafted')
      if (crafted?.type !== 'item_crafted') throw new Error('no craft')
      return { act, item: crafted.item }
    })
    for (const { act, item } of results) {
      const b = ACT_BUDGETS[act].item
      expect(averageDamage(item.attributes.damage!)).toBeLessThanOrEqual(b.weaponDamageAvgMax)
      expect(item.attributes.attackBonus).toBeLessThanOrEqual(b.attackBonusMax)
      expect(item.attributes.value).toBeLessThanOrEqual(b.valueMax)
      expect(item.attributes.heal).toBe(0) // weapons never heal
      expect(item.attributes.keyId).toBeNull()
      expect(item.clamped).toBe(true)
    }
    expect(averageDamage(results[0]!.item.attributes.damage!)).toBeLessThan(averageDamage(results[2]!.item.attributes.damage!))
    expect(JSON.stringify(recipe)).toBe(frozen) // the cache entry itself is never altered
  })

  it('caches refusals and treats unreadable or outdated docs as misses', () => {
    const refusal = newRecipe('Strange Coin', 'Gold Coin', { refusal: '' }, 'llm', 1)
    expect(refusal).toMatchObject({ result: null, refusal: 'They do not fit together.' })
    expect(usableRecipe(refusal)).toEqual(refusal)
    expect(usableRecipe({ ...refusal, version: RECIPE_VERSION + 1 })).toBeNull()
    expect(usableRecipe({ pairKey: 'x' })).toBeNull()
    expect(usableRecipe(undefined)).toBeNull()
  })

  it('keeps the crafted item in the freed slot and asks for its icon', () => {
    const w = newWorld()
    const res = applyPlayerAction(w, { kind: 'craft', itemIdA: itemId(w, 'Torch'), itemIdB: itemId(w, 'Short Sword'), result: cacheableProposal(MIGHTY) }, OPTS)
    const bar = res.world.adventure.player.hotbar
    expect(bar[0]?.name).toBe('Thunder Spear')
    expect(bar.filter(Boolean)).toHaveLength(2)
    expect(imageRequestsOf(res.events)).toEqual([expect.objectContaining({ kind: 'item_icon', prompt: 'a spear wrapped in crackling copper wire', transparent: true })])
  })
})

describe('item icons for every source (M5)', () => {
  it('requests an icon for a character\'s goods once they reach the player', () => {
    const { world, id } = spawn(newWorld(), {
      hostile: false,
      role: 'npc',
      inventory: [{ name: 'Brass Key', description: 'Old.', class: 'key', tags: ['metal'], spritePrompt: 'a brass key' }],
    })
    const keyId = world.characters[id]!.inventory[0]!.id
    const res = ok(world, { name: 'give_item', args: { itemId: keyId, fromCharacterId: id } })
    expect(imageRequestsOf(res.events)).toEqual([expect.objectContaining({ kind: 'item_icon', target: expect.objectContaining({ ownerId: keyId }) })])
  })

  it('does not ask again for an item that already has an icon', () => {
    const w = newWorld()
    const rope = w.rooms[w.adventure.currentRoomId]!.groundItems[0]!
    rope.sprite.assetId = 'a'.repeat(40)
    const res = applyPlayerAction(w, { kind: 'pick_up', itemId: rope.id }, OPTS)
    expect(imageRequestsOf(res.events)).toEqual([])
  })
})

describe('select-to-use contract (M5)', () => {
  it('accepts an item via with an optional hotspot or character target', () => {
    expect(TurnViaSchema.parse({ kind: 'use', itemId: 'item-3-rope' })).toEqual({ kind: 'use', itemId: 'item-3-rope' })
    expect(TurnViaSchema.parse({ kind: 'use', itemId: 'item-3-rope', hotspotId: 'lever', tap: true })).toMatchObject({ hotspotId: 'lever', tap: true })
    expect(TurnViaSchema.safeParse({ kind: 'use', itemId: 'Bad Id' }).success).toBe(false)
    expect(TurnViaSchema.safeParse({ kind: 'use', itemId: 'item-1', extra: 1 }).success).toBe(false)
  })

  it('refuses crafting an item with itself at the boundary', () => {
    const base = { adventureId: 'a1', orientation: 'portrait' }
    expect(CraftItemsRequestSchema.safeParse({ ...base, itemIdA: 'item-1-a', itemIdB: 'item-1-a' }).success).toBe(false)
    expect(CraftItemsRequestSchema.safeParse({ ...base, itemIdA: 'item-1-a', itemIdB: 'item-2-b' }).success).toBe(true)
  })

  it('writes tap texts for using an item', () => {
    expect(itemUseText('Coil of Rope', { label: 'the rusty lever' })).toBe('I use the Coil of Rope on the rusty lever')
    expect(itemUseText('Bitter Tonic', { label: 'Mira', character: true })).toBe('I use the Bitter Tonic on Mira')
    expect(itemUseText('Torch')).toBe('I use the Torch')
  })
})
