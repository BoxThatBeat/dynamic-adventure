import { z } from 'zod'
import { MAX_CHARACTER_INVENTORY, buyPrice, sellPrice } from './balance'
import { reject, type Ctx } from './context'
import { changeGold, findCharacter, giveToPlayer, removeFromHotbar, requireHotbarItem } from './effects'
import type { RejectionCode } from './events'
import { protectedItems } from './objectives'
import type { Adventure, Character, Item } from './state'
import { HANDS_FULL, firstFreeSlot } from './world'

/**
 * Trading (M21): buying from and selling to a trader is the game's own business, decided here in
 * code: the trade panel lists what can be bought and sold and why not, and the `tradeItem` callable
 * runs `buy` / `sell` through the engine (engine.ts applyPlayerAction) in one transaction. No
 * storyteller call, no daily turn, and the story turn counter does not move. Prices come from
 * balance.ts (buyPrice / sellPrice: the item's value and the trader's trust). A trader's stock is
 * their inventory: what they sell leaves it, what they buy joins it (up to MAX_CHARACTER_INVENTORY).
 * The storyteller can no longer charge or pay gold for items (tools.ts RETIRED_TRADE_ARGS), and
 * never hands over a trader's wares as if sold (engine.ts give_item).
 */

const id = z.string().min(1).max(80)

export const TradeActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('buy'), traderId: id, itemId: id }).strict(),
  z.object({ kind: z.literal('sell'), traderId: id, itemId: id }).strict(),
])
export type TradeAction = z.infer<typeof TradeActionSchema>

/** Someone who buys and sells (the cast call's traders and the storyteller's merchants). */
export function isTrader(c: Pick<Character, 'role'>): boolean {
  return c.role === 'merchant'
}

type TradeWorld = { adventure: Adventure }

/** Why the player cannot trade with this character at all right now; null when they can. */
export function tradeRefusal(world: TradeWorld, c: Character | null | undefined): string | null {
  const adv = world.adventure
  if (!c) return 'there is nobody here by that name to trade with'
  if (!isTrader(c)) return `${c.name} does not buy or sell`
  if (c.status !== 'active' || c.roomId !== adv.currentRoomId) return `${c.name} is not here`
  if (adv.status !== 'active') return 'the adventure has ended'
  if (c.hostile) return `${c.name} will not trade with you`
  if (adv.combat) return 'there is no time to trade in the middle of a fight'
  return null
}

/** Why the player cannot buy this ware now (not enough gold, hands full); null when they can. */
export function buyRefusal(world: TradeWorld, trader: Character, item: Item): string | null {
  const price = buyPrice(item.attributes.value, trader.trust)
  const gold = world.adventure.player.gold
  if (price > gold) return `not enough gold: ${item.name} costs ${price} and you have ${gold}`
  if (firstFreeSlot(world) < 0) return HANDS_FULL
  return null
}

/** Why the trader will not buy this item from the player (quest item, worthless, no room); null when they will. */
export function sellRefusal(world: TradeWorld, trader: Character, item: Item): string | null {
  const quest = protectedItems(world.adventure).get(item.id)
  if (quest) return `${item.name} is needed for the quest "${quest.title}"; it cannot be sold`
  if (sellPrice(item.attributes.value, trader.trust) <= 0) return `${trader.name} would pay nothing for ${item.name}`
  if (trader.inventory.length >= MAX_CHARACTER_INVENTORY) return `${trader.name} cannot carry any more`
  return null
}

export interface TradeRow {
  item: Item
  /** Gold the player pays (wares) or receives (their own items). */
  price: number
  /** Why this row cannot be traded now, or null. */
  refusal: string | null
}

export interface TradeOffer {
  trader: Character
  /** Why there is no trading with them at all now (the rows are then all refused too), or null. */
  refusal: string | null
  gold: number
  /** The trader's stock with what each costs. */
  wares: TradeRow[]
  /** The player's items with what the trader pays. */
  sellable: TradeRow[]
}

/** Everything the trade panel shows, computed by the same rules the engine applies. */
export function tradeOffer(world: TradeWorld, trader: Character): TradeOffer {
  const refusal = tradeRefusal(world, trader)
  const hotbar = world.adventure.player.hotbar.filter((it): it is Item => it !== null)
  return {
    trader,
    refusal,
    gold: world.adventure.player.gold,
    wares: trader.inventory.map((item) => ({ item, price: buyPrice(item.attributes.value, trader.trust), refusal: refusal ?? buyRefusal(world, trader, item) })),
    sellable: hotbar.map((item) => ({ item, price: sellPrice(item.attributes.value, trader.trust), refusal: refusal ?? sellRefusal(world, trader, item) })),
  }
}

// ---------------------------------------------------------------- engine (inside a Ctx)

function refusalCode(reason: string): RejectionCode {
  if (reason === HANDS_FULL || reason.includes('cannot carry')) return 'capacity'
  if (reason.startsWith('not enough gold')) return 'insufficient_gold'
  if (reason.includes('fight')) return 'in_combat'
  if (reason.includes('not here')) return 'not_present'
  return 'not_allowed'
}

function requireTrader(ctx: Ctx, traderId: string): Character {
  const trader = findCharacter(ctx, traderId)
  const why = tradeRefusal(ctx.world, trader)
  if (why) reject(trader ? refusalCode(why) : 'not_found', why)
  return trader!
}

/** The player buys one of the trader's wares at buyPrice: gold out, the item into the hotbar. */
export function buyFrom(ctx: Ctx, traderId: string, itemId: string): void {
  const trader = requireTrader(ctx, traderId)
  const idx = trader.inventory.findIndex((it) => it.id === itemId)
  if (idx < 0) reject('not_found', `${trader.name} has no such thing for sale (any more)`)
  const item = trader.inventory[idx]!
  const why = buyRefusal(ctx.world, trader, item)
  if (why) reject(refusalCode(why), why)
  const price = buyPrice(item.attributes.value, trader.trust)
  trader.inventory.splice(idx, 1)
  changeGold(ctx, -price, `bought ${item.name} from ${trader.name}`, 'trade')
  giveToPlayer(ctx, item, 'character', trader.id, price)
}

/** The player sells a hotbar item to the trader at sellPrice: the item joins their stock, gold in. */
export function sellTo(ctx: Ctx, traderId: string, itemId: string): void {
  const trader = requireTrader(ctx, traderId)
  const { item, slot } = requireHotbarItem(ctx, itemId)
  const why = sellRefusal(ctx.world, trader, item)
  if (why) reject(refusalCode(why), why)
  const price = sellPrice(item.attributes.value, trader.trust)
  removeFromHotbar(ctx, slot, 'sold', trader.id, price)
  trader.inventory.push(item)
  changeGold(ctx, price, `sold ${item.name} to ${trader.name}`, 'trade')
}

/** The transcript line a trade writes (code, not the storyteller); null for a refused one. */
export function tradeLine(action: TradeAction, before: TradeWorld & { characters: Record<string, Character> }): { input: string; narration: string } {
  const trader = before.characters[action.traderId]
  const name = trader?.name ?? 'the trader'
  if (action.kind === 'buy') {
    const item = trader?.inventory.find((it) => it.id === action.itemId)
    const price = item && trader ? buyPrice(item.attributes.value, trader.trust) : 0
    return { input: `Buy ${item?.name ?? 'something'} from ${name}`, narration: `You buy ${item?.name ?? 'something'} from ${name} for ${price} gold.` }
  }
  const item = before.adventure.player.hotbar.find((it) => it?.id === action.itemId)
  const price = item && trader ? sellPrice(item.attributes.value, trader.trust) : 0
  return { input: `Sell ${item?.name ?? 'something'} to ${name}`, narration: `You sell ${item?.name ?? 'something'} to ${name} for ${price} gold.` }
}
