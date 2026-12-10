import { HANDS_FULL, HOTBAR_SIZE, buyPrice, sellPrice, type AdventureDoc, type Character, type Item, type TradeAction } from '@adventure/shared'
import { render as rtlRender, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { firestoreMock } from '../../test/firestoreMock'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))

const { TradePanel } = await import('./TradePanel')
const { PlayerPanel } = await import('../game/PlayerPanel')
const { resetAssetCache } = await import('../../hooks/useAsset')
const { MediaScope } = await import('../../hooks/mediaScope')
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: ({ children }: { children: ReactNode }) => <MediaScope adventureId="adv-1">{children}</MediaScope> })

/**
 * M21: the trade panel (buying and selling are the game's: no storyteller) and the Trade chip in the
 * story sheet. Prices and refusals come from the shared rules (trade.ts / balance.ts).
 */

function item(id: string, name: string, value: number, over: Partial<Item> = {}): Item {
  return {
    id,
    name,
    description: `A ${name.toLowerCase()}.`,
    class: 'tool',
    tags: [],
    attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value, keyId: null },
    sprite: { prompt: name, assetId: null },
    origin: 'start',
    createdTurn: 0,
    clamped: false,
    ...over,
  }
}

const lamp = item('item-1-lamp', 'Brass Lamp', 6)
const sword = item('item-2-sword', 'Long Sword', 10, { class: 'weapon', attributes: { damage: { count: 1, sides: 8, bonus: 1 }, attackBonus: 1, armor: 0, heal: 0, uses: null, value: 10, keyId: null } })
const map = item('item-3-map', 'Old Map', 12)
const pebble = item('item-4-pebble', 'Pebble', 1)

function trader(over: Partial<Character> = {}): Character {
  return {
    id: 'char-1-tamsin',
    name: 'Tamsin',
    description: 'A trader.',
    role: 'merchant',
    attributes: { species: 'human', personality: 'shrewd', goal: 'profit' },
    stats: { hp: 8, maxHp: 8, might: 0, agility: 1, wits: 2, armor: 0, damage: { count: 1, sides: 3, bonus: 0 } },
    trust: 0,
    hostile: false,
    status: 'active',
    roomId: 'room-1',
    slotId: 'right',
    inventory: [lamp],
    memory: '',
    notes: [],
    sprite: { prompt: 'trader', assetId: null, variants: [], activeVariant: null },
    voice: { ttsVoice: null, style: '' },
    themeSongUrl: null,
    themeId: null,
    createdTurn: 0,
    clamped: false,
    ...over,
  } as Character
}

function adventure(hotbar: (Item | null)[], gold: number, over: Partial<AdventureDoc> = {}): AdventureDoc {
  return {
    currentRoomId: 'room-1',
    status: 'active',
    combat: null,
    objectives: [
      {
        id: 'obj-1',
        kind: 'primary',
        title: 'The lost road',
        description: '',
        status: 'active',
        act: 1,
        steps: [{ gates: [{ type: 'has_item', state: 'open', item: { id: map.id, name: map.name }, label: 'Keep the map' }] }],
        failConditions: [],
      },
    ],
    player: { name: 'Ada', gold, hotbar: Array.from({ length: HOTBAR_SIZE }, (_, i) => hotbar[i] ?? null), stats: {}, deaths: 0, growth: [] },
    ...over,
  } as unknown as AdventureDoc
}

beforeEach(() => {
  resetAssetCache()
  firestoreMock.reset()
})

describe('the trade panel (M21)', () => {
  it('lists wares with buy prices, the player’s items with what the trader pays, and the gold; buy and sell send the action', async () => {
    const onTrade = vi.fn<(a: TradeAction) => void>()
    render(<TradePanel adventure={adventure([sword, pebble], 10)} trader={trader()} busy={false} note={null} onTrade={onTrade} onClose={() => {}} />)
    const panel = screen.getByRole('dialog', { name: 'Trade with Tamsin' })
    expect(within(panel).getByRole('img', { name: 'Your gold 10' })).toHaveTextContent('10')
    const ware = screen.getAllByTestId('trade-ware')
    expect(ware).toHaveLength(1)
    expect(ware[0]).toHaveTextContent(`Brass Lamp`)
    expect(ware[0]).toHaveTextContent(String(buyPrice(6, 0)))
    await userEvent.click(screen.getByRole('button', { name: `Buy Brass Lamp for ${buyPrice(6, 0)} gold` }))
    expect(onTrade).toHaveBeenLastCalledWith({ kind: 'buy', traderId: 'char-1-tamsin', itemId: lamp.id })
    const own = screen.getAllByTestId('trade-own')
    expect(own.map((r) => r.getAttribute('data-refused'))).toEqual(['false', 'true'])
    // The shared item details: every stat the item has.
    expect(own[0]).toHaveTextContent('Damage 1d8+1 · Attack +1 · Worth 10 gold')
    expect(own[0]).toHaveTextContent(`+${sellPrice(10, 0)}`)
    expect(own[1]).toHaveTextContent('Tamsin would pay nothing for Pebble')
    expect(screen.getByRole('button', { name: 'Sell Pebble for 0 gold' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: `Sell Long Sword for ${sellPrice(10, 0)} gold` }))
    expect(onTrade).toHaveBeenLastCalledWith({ kind: 'sell', traderId: 'char-1-tamsin', itemId: sword.id })
  })

  it('says why a row cannot be traded: not enough gold, hands full, a quest item', () => {
    const { unmount } = render(<TradePanel adventure={adventure([sword, map], 3)} trader={trader()} busy={false} note={null} onTrade={() => {}} onClose={() => {}} />)
    expect(screen.getByTestId('trade-ware')).toHaveTextContent('Not enough gold: Brass Lamp costs 6 and you have 3')
    expect(screen.getByRole('button', { name: /^Buy Brass Lamp/ })).toBeDisabled()
    expect(screen.getAllByTestId('trade-own')[1]).toHaveTextContent('Old Map is needed for the quest "The lost road"; it cannot be sold')
    unmount()
    const full = Array.from({ length: HOTBAR_SIZE }, (_, i) => item(`item-s${i}`, `Stone ${i}`, 1))
    render(<TradePanel adventure={adventure(full, 50)} trader={trader()} busy={false} note={null} onTrade={() => {}} onClose={() => {}} />)
    expect(screen.getByTestId('trade-ware')).toHaveTextContent(HANDS_FULL.charAt(0).toUpperCase() + HANDS_FULL.slice(1))
  })

  it('is closed in a fight or with a hostile trader, shows a refused trade’s words and waits while busy; Escape closes', async () => {
    const onClose = vi.fn<() => void>()
    const fight = adventure([sword], 10, { combat: { roomId: 'room-1' } } as unknown as Partial<AdventureDoc>)
    const { rerender } = render(<TradePanel adventure={fight} trader={trader()} busy={false} note="That didn't work: not enough gold." onTrade={() => {}} onClose={onClose} />)
    expect(screen.getByTestId('trade-closed')).toHaveTextContent('There is no time to trade in the middle of a fight.')
    expect(screen.getByTestId('trade-note')).toHaveTextContent("That didn't work: not enough gold.")
    expect(screen.getAllByRole('button', { name: /^(Buy|Sell) / }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
    rerender(<TradePanel adventure={adventure([sword], 10)} trader={trader()} busy note={null} onTrade={() => {}} onClose={onClose} />)
    expect(screen.getByTestId('trade-pending')).toHaveTextContent('Trading…')
    expect(screen.getByRole('button', { name: /^Buy Brass Lamp/ })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
    rerender(<TradePanel adventure={adventure([sword], 10)} trader={trader({ hostile: true })} busy={false} note={null} onTrade={() => {}} onClose={onClose} />)
    expect(screen.getByTestId('trade-closed')).toHaveTextContent('Tamsin will not trade with you.')
  })
})

describe('the Trade chip in the story sheet (M21)', () => {
  it('shows one per peaceful trader here and opens the panel; none in a fight', async () => {
    const onTrade = vi.fn<(id: string) => void>()
    const adv = adventure([sword], 10)
    const others = [trader(), trader({ id: 'char-2-mira', name: 'Mira', role: 'npc' }), trader({ id: 'char-3-brute', name: 'Brute', hostile: true })]
    const { rerender } = render(<PlayerPanel adventure={adv} room={null} disabled={false} onSuggest={() => {}} characters={others} onTrade={onTrade} />)
    expect(screen.getAllByTestId('trade-chip').map((b) => b.textContent)).toEqual(['Tamsin'])
    await userEvent.click(screen.getByRole('button', { name: 'Trade with Tamsin' }))
    expect(onTrade).toHaveBeenCalledWith('char-1-tamsin')
    rerender(<PlayerPanel adventure={{ ...adv, combat: { roomId: 'room-1' } } as unknown as AdventureDoc} room={null} disabled={false} onSuggest={() => {}} characters={others} onTrade={onTrade} />)
    expect(screen.queryByTestId('trade-chip')).toBeNull()
  })
})
