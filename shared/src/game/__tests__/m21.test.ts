import { describe, expect, it } from 'vitest'
import {
  ACT_BUDGETS,
  AdventureSchema,
  HANDS_FULL,
  HOTBAR_SIZE,
  MAX_CHARACTER_INVENTORY,
  TRUST,
  applyPlayerAction,
  buyPercent,
  buyPrice,
  compactHotbar,
  parseToolCall,
  sellPercent,
  sellPrice,
  toolDeclarations,
  tradeLine,
  tradeOffer,
  type Item,
  type Resolution,
  type World,
} from '../index'
import { OPTS, apply, eventOf, itemId, newWorld, ok, patch, spawn } from './fixtures'

/**
 * M21: trading is the game's own (code, no storyteller), and the hotbar tidies itself.
 * Prices: balance.ts buyPrice / sellPrice. Trades: trade.ts through applyPlayerAction.
 */

const WARES = [
  { name: 'Brass Lamp', description: 'Bright.', class: 'tool', tags: ['light_source'], spritePrompt: 'lamp', value: 6 },
  { name: 'Iron Pot', description: 'Heavy.', class: 'tool', tags: ['metal'], spritePrompt: 'pot', value: 4 },
]

function shop(world: World = newWorld(), overrides: Record<string, unknown> = {}): { world: World; id: string } {
  return spawn(world, { hostile: false, role: 'merchant', name: 'Tamsin', trust: 0, inventory: WARES, ...overrides })
}

const hotbarNames = (w: World) => w.adventure.player.hotbar.map((it) => it?.name ?? null)
const goldOf = (r: Resolution) => r.world.adventure.player.gold

describe('prices (balance.ts)', () => {
  it('charges 150 % … 100 % … 50 % of value and pays 20 % … 30 % … 40 %, in steps of 5 with trust', () => {
    expect([-100, -50, 0, 50, 100].map(buyPercent)).toEqual([150, 125, 100, 75, 50])
    expect([-100, -50, 0, 50, 100].map(sellPercent)).toEqual([20, 25, 30, 35, 40])
    expect(buyPercent(-999)).toBe(150)
    expect(sellPercent(999)).toBe(40)
    expect(buyPrice(10, 0)).toBe(10)
    expect(buyPrice(10, 60)).toBe(7)
    expect(buyPrice(10, -100)).toBe(15)
    expect(buyPrice(0, 0)).toBe(1) // nothing is free
    expect(sellPrice(10, 0)).toBe(3)
    expect(sellPrice(10, 100)).toBe(4)
    expect(sellPrice(2, 100)).toBe(0) // too little to be worth their while
    expect(sellPrice(Number.NaN, 0)).toBe(0)
  })

  it('has no money loop: for every value and any two trusts, selling pays less than buying cost', () => {
    const maxValue = Math.max(...Object.values(ACT_BUDGETS).map((b) => b.item.valueMax))
    for (let value = 0; value <= maxValue; value++) {
      let cheapestBuy = Infinity
      let bestSell = -Infinity
      for (let trust = TRUST.min; trust <= TRUST.max; trust++) {
        cheapestBuy = Math.min(cheapestBuy, buyPrice(value, trust))
        bestSell = Math.max(bestSell, sellPrice(value, trust))
      }
      expect({ value, loop: bestSell >= cheapestBuy }).toEqual({ value, loop: false })
    }
  })
})

describe('buying and selling (trade.ts)', () => {
  it('buys a ware: gold out with a notice, the item into the first free slot, the trader’s stock shrinks; no story turn', () => {
    const { world, id } = shop()
    const lamp = world.characters[id]!.inventory[0]!
    const r = applyPlayerAction(world, { kind: 'buy', traderId: id, itemId: lamp.id }, OPTS)
    expect(r.rejections).toEqual([])
    expect(goldOf(r)).toBe(10 - 6)
    expect(eventOf(r.events, 'player_changed')).toMatchObject({ stat: 'gold', delta: -6, kind: 'trade', cause: 'bought Brass Lamp from Tamsin' })
    expect(eventOf(r.events, 'item_received')).toMatchObject({ from: 'character', fromId: id, pricePaid: 6, slot: 3 })
    expect(r.world.adventure.player.hotbar[3]?.id).toBe(lamp.id)
    expect(r.world.characters[id]!.inventory.map((it) => it.name)).toEqual(['Iron Pot'])
    expect(r.world.adventure.turn).toBe(world.adventure.turn)
    expect(r.world.adventure.tension).toBe(world.adventure.tension)
    expect(r.rolls).toEqual([])
  })

  it('sells a hotbar item: gold in with a notice, it joins the trader’s stock, and the hotbar closes the gap', () => {
    const { world, id } = shop(newWorld(), { trust: 50 })
    const torch = patch(world, (w) => void (w.adventure.player.hotbar[1]!.attributes.value = 10))
    const r = applyPlayerAction(torch, { kind: 'sell', traderId: id, itemId: itemId(torch, 'Torch') }, OPTS)
    expect(r.rejections).toEqual([])
    expect(goldOf(r)).toBe(10 + 3) // 35 % of 10, rounded down
    expect(eventOf(r.events, 'player_changed')).toMatchObject({ stat: 'gold', delta: 3, kind: 'trade', cause: 'sold Torch to Tamsin' })
    expect(eventOf(r.events, 'item_removed')).toMatchObject({ cause: 'sold', toCharacterId: id, payment: 3, summary: expect.stringContaining('sells Torch to Tamsin for 3 gold') })
    expect(r.world.characters[id]!.inventory.map((it) => it.name)).toEqual(['Brass Lamp', 'Iron Pot', 'Torch'])
    expect(hotbarNames(r.world).slice(0, 3)).toEqual(['Short Sword', 'Healing Draught', null])
    // …and it can be bought back, for more than it fetched.
    const again = applyPlayerAction(r.world, { kind: 'buy', traderId: id, itemId: itemId(torch, 'Torch') }, OPTS)
    expect(goldOf(again)).toBe(13 - buyPrice(10, 50))
    expect(buyPrice(10, 50)).toBeGreaterThan(3)
  })

  it('refuses with a reason and changes nothing: not enough gold, hands full, gone from stock', () => {
    const { world, id } = shop()
    const lamp = world.characters[id]!.inventory[0]!
    const poor = patch(world, (w) => void (w.adventure.player.gold = 5))
    const broke = applyPlayerAction(poor, { kind: 'buy', traderId: id, itemId: lamp.id }, OPTS)
    expect(broke.rejections[0]).toMatchObject({ code: 'insufficient_gold', reason: 'not enough gold: Brass Lamp costs 6 and you have 5' })
    expect(broke.world).toEqual(poor)
    const full = patch(world, (w) => {
      const stone = w.adventure.player.hotbar[0]!
      w.adventure.player.hotbar = Array.from({ length: HOTBAR_SIZE }, (_, i) => ({ ...stone, id: `item-stone-${i}`, name: `Stone ${i}` }))
    })
    const hands = applyPlayerAction(full, { kind: 'buy', traderId: id, itemId: lamp.id }, OPTS)
    expect(hands.rejections[0]).toMatchObject({ code: 'capacity', reason: HANDS_FULL })
    expect(hands.world.characters[id]!.inventory).toHaveLength(2)
    expect(hands.world.adventure.player.gold).toBe(10)
    const bought = applyPlayerAction(world, { kind: 'buy', traderId: id, itemId: lamp.id }, OPTS).world
    expect(applyPlayerAction(bought, { kind: 'buy', traderId: id, itemId: lamp.id }, OPTS).rejections[0]).toMatchObject({ code: 'not_found' })
  })

  it('never sells a quest item, nothing worth nothing to them, nor to a trader who cannot carry more', () => {
    const { world, id } = shop()
    const torch = itemId(world, 'Torch')
    const quest = ok(world, {
      name: 'propose_objective',
      args: { title: 'Light for Tamsin', description: 'Bring Tamsin a light.', steps: [{ type: 'deliver_item', item: torch, character: id }], giverCharacterId: id },
    }).world
    const needed = applyPlayerAction(quest, { kind: 'sell', traderId: id, itemId: torch }, OPTS)
    expect(needed.rejections[0]).toMatchObject({ code: 'not_allowed', reason: 'Torch is needed for the quest "Light for Tamsin"; it cannot be sold' })
    // The story may still hand it over as the delivery (a gift, not a sale).
    const delivered = ok(quest, { name: 'take_item', args: { itemId: torch, toCharacterId: id, reason: 'delivered' } })
    expect(delivered.world.characters[id]!.inventory.map((it) => it.id)).toContain(torch)
    expect(delivered.world.adventure.player.gold).toBe(10)

    const cheap = patch(world, (w) => void (w.adventure.player.hotbar[1]!.attributes.value = 2))
    expect(applyPlayerAction(cheap, { kind: 'sell', traderId: id, itemId: torch }, OPTS).rejections[0]).toMatchObject({ reason: 'Tamsin would pay nothing for Torch' })
    const stocked = patch(world, (w) => {
      const c = w.characters[id]!
      c.inventory = Array.from({ length: MAX_CHARACTER_INVENTORY }, (_, i) => ({ ...c.inventory[0]!, id: `item-ware-${i}` }))
      w.adventure.player.hotbar[1]!.attributes.value = 10
    })
    expect(applyPlayerAction(stocked, { kind: 'sell', traderId: id, itemId: torch }, OPTS).rejections[0]).toMatchObject({ code: 'capacity', reason: 'Tamsin cannot carry any more' })
  })

  it('only with a present, peaceful trader, outside a fight', () => {
    const { world, id } = shop()
    const lamp = world.characters[id]!.inventory[0]!.id
    const buy = (w: World, traderId = id) => applyPlayerAction(w, { kind: 'buy', traderId, itemId: lamp }, OPTS).rejections[0]
    expect(buy(patch(world, (w) => void (w.characters[id]!.hostile = true)))).toMatchObject({ reason: 'Tamsin will not trade with you' })
    expect(buy(patch(world, (w) => void (w.characters[id]!.roomId = 'room-elsewhere')))).toMatchObject({ code: 'not_present', reason: 'Tamsin is not here' })
    expect(buy(patch(world, (w) => void (w.characters[id]!.role = 'npc')))).toMatchObject({ reason: 'Tamsin does not buy or sell' })
    expect(buy(world, 'char-404')).toMatchObject({ code: 'not_found' })
    const fight = spawn(world).world
    const fighting = ok(fight, { name: 'attack', args: { attackerId: Object.keys(fight.characters).at(-1)!, targetId: 'player' } }).world
    expect(fighting.adventure.combat).not.toBeNull()
    expect(buy(fighting)).toMatchObject({ code: 'in_combat' })
  })

  it('the trade panel’s offer shows the same prices and refusals the engine applies', () => {
    const { world, id } = shop()
    const poor = patch(world, (w) => void (w.adventure.player.gold = 5))
    const offer = tradeOffer(poor, poor.characters[id]!)
    expect(offer).toMatchObject({ refusal: null, gold: 5 })
    expect(offer.wares.map((r) => [r.item.name, r.price, r.refusal])).toEqual([
      ['Brass Lamp', 6, 'not enough gold: Brass Lamp costs 6 and you have 5'],
      ['Iron Pot', 4, null],
    ])
    expect(offer.sellable.map((r) => r.item.name)).toEqual(['Short Sword', 'Torch', 'Healing Draught'])
    for (const row of offer.sellable) {
      const r = applyPlayerAction(poor, { kind: 'sell', traderId: id, itemId: row.item.id }, OPTS)
      expect(r.rejections[0]?.reason ?? null).toBe(row.refusal)
      expect(goldOf(r)).toBe(row.refusal ? 5 : 5 + row.price)
    }
    const hostile = patch(world, (w) => void (w.characters[id]!.hostile = true))
    const closed = tradeOffer(hostile, hostile.characters[id]!)
    expect(closed.refusal).toBe('Tamsin will not trade with you')
    expect(closed.wares.every((r) => r.refusal === closed.refusal)).toBe(true)
  })

  it('writes a short line for the log in code', () => {
    const { world, id } = shop()
    const lamp = world.characters[id]!.inventory[0]!
    expect(tradeLine({ kind: 'buy', traderId: id, itemId: lamp.id }, world)).toEqual({ input: 'Buy Brass Lamp from Tamsin', narration: 'You buy Brass Lamp from Tamsin for 6 gold.' })
    const sword = itemId(world, 'Short Sword')
    expect(tradeLine({ kind: 'sell', traderId: id, itemId: sword }, world).input).toBe('Sell Short Sword to Tamsin')
  })
})

describe('the storyteller no longer trades (M21)', () => {
  it('has no price or payment in its tools, and a call that still names one is refused whole', () => {
    const decl = Object.fromEntries(toolDeclarations().map((d) => [d.name, JSON.stringify(d.parameters)]))
    expect(decl.give_item).not.toContain('"price"')
    expect(decl.take_item).not.toContain('"payment"')
    expect(parseToolCall({ name: 'give_item', args: { itemId: 'x', price: 6 } })).toMatchObject({ ok: false, reason: expect.stringContaining('trade panel') })
    expect(parseToolCall({ name: 'take_item', args: { itemId: 'x', payment: '3', reason: 'sold' } })).toMatchObject({ ok: false })
    expect(parseToolCall({ name: 'give_item', args: { itemId: 'x', price: 0 } })).toMatchObject({ ok: true })
  })

  it('cannot hand over a trader’s wares or take goods for one; gifts and loot still work', () => {
    const { world, id } = shop()
    const lamp = world.characters[id]!.inventory[0]!
    expect(apply(world, { name: 'give_item', args: { itemId: lamp.id, fromCharacterId: id } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
    expect(apply(world, { name: 'take_item', args: { itemId: itemId(world, 'Torch'), toCharacterId: id, reason: 'sold' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
    const gift = ok(world, { name: 'give_item', args: { fromCharacterId: id, newItem: { name: 'Lucky Button', description: '', class: 'misc', tags: [], spritePrompt: 'button' } } })
    expect(gift.world.adventure.player.gold).toBe(10)
    // A trader turned foe drops their stock as loot when beaten (no trade panel for them).
    const foe = patch(world, (w) => void (w.characters[id]!.hostile = true))
    expect(apply(foe, { name: 'give_item', args: { itemId: lamp.id, fromCharacterId: id } }).rejections).toEqual([])
  })
})

describe('a hotbar without gaps (M21)', () => {
  it('moves items left whenever one leaves: used up, dropped, given, combined', () => {
    const w = patch(newWorld(), (x) => void (x.adventure.player.hotbar[2]!.attributes.uses = 1))
    const used = applyPlayerAction(patch(w, (x) => void (x.adventure.player.stats.hp = 5)), { kind: 'consume', itemId: itemId(w, 'Healing Draught') }, OPTS)
    expect(hotbarNames(used.world).slice(0, 3)).toEqual(['Short Sword', 'Torch', null])
    const dropped = applyPlayerAction(w, { kind: 'drop', itemId: itemId(w, 'Short Sword') }, OPTS)
    expect(hotbarNames(dropped.world).slice(0, 3)).toEqual(['Torch', 'Healing Draught', null])
    const { world: met, id } = spawn(w, { hostile: false, role: 'npc', name: 'Mira' })
    const given = ok(met, { name: 'take_item', args: { itemId: itemId(w, 'Torch'), toCharacterId: id, reason: 'a gift' } })
    expect(hotbarNames(given.world).slice(0, 3)).toEqual(['Short Sword', 'Healing Draught', null])
    const crafted = applyPlayerAction(w, {
      kind: 'craft',
      itemIdA: itemId(w, 'Short Sword'),
      itemIdB: itemId(w, 'Torch'),
      result: { name: 'Burning Blade', description: '', class: 'weapon', tags: ['fire'], spritePrompt: 'blade' },
    }, OPTS)
    expect(hotbarNames(crafted.world).slice(0, 3)).toEqual(['Burning Blade', 'Healing Draught', null])
    // Every resolution ends compact.
    for (const r of [used, dropped, given, crafted]) {
      const bar = r.world.adventure.player.hotbar
      expect(bar).toHaveLength(HOTBAR_SIZE)
      expect(bar).toEqual(compactHotbar(bar))
    }
  })

  it('reads an old save with gaps as compacted (same items, same order, gaps last)', () => {
    const w = newWorld()
    const [sword, torch, draught] = w.adventure.player.hotbar as Item[]
    const stored = JSON.parse(JSON.stringify({ ...w.adventure, player: { ...w.adventure.player, hotbar: [null, sword, null, null, torch, null, draught, null] } }))
    const parsed = AdventureSchema.parse(stored)
    expect(parsed.player.hotbar.map((it) => it?.name ?? null)).toEqual(['Short Sword', 'Torch', 'Healing Draught', null, null, null, null, null])
    expect(compactHotbar([null, 'a', null, 'b'])).toEqual(['a', 'b', null, null])
    expect(compactHotbar([])).toEqual([])
  })
})
