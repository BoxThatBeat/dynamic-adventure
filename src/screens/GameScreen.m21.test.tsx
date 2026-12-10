import { DEFAULT_SLOTS, buyPrice, type Character, type Room } from '@adventure/shared'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { enemy, item } from '../test/combatFixtures'
import { adventureDoc, turnRecord } from '../test/fixtures'
import { firestoreMock } from '../test/firestoreMock'
import { resetAssetCache } from '../hooks/useAsset'
import { resetThemeCache } from '../hooks/useThemes'
import { resetClipCache } from '../lib/audio/clipCache'

// M21 on the game screen: the trade panel opens from the story sheet's Trade chip, a trade goes to
// tradeItem (never takeTurn), and like every step it is over only once its save is on screen.
vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../lib/orientation', () => ({ useOrientation: () => 'portrait' }))
type Answer = { n: number | null; status: string; reason: string | null; narration: string }
const tradeItem = vi.fn<(req: unknown) => Promise<Answer>>()
const takeTurn = vi.fn<(req: unknown) => Promise<unknown>>()
vi.mock('../api', () => ({
  takeTurn: (req: unknown) => takeTurn(req),
  tradeItem: (req: unknown) => tradeItem(req),
  craftItems: vi.fn<() => Promise<never>>(),
  playerAction: vi.fn<() => Promise<never>>(),
  ensureOrientation: vi.fn<() => Promise<{ changed: boolean }>>(async () => ({ changed: false })),
  retryAsset: vi.fn<() => Promise<never>>(),
  speakLine: vi.fn<() => Promise<unknown>>(async () => ({ status: 'unavailable', url: null, cached: false, resetsAtMs: null })),
  updateSettings: vi.fn<() => Promise<never>>(),
}))

const lamp = item('item-7-lamp', 'Brass Lamp', { value: 6 }, 'tool')
const tamsin: Character = enemy('char-1-tamsin', 'Tamsin', { role: 'merchant', hostile: false, trust: 0, slotId: 'right', inventory: [lamp] })
const room: Room = {
  id: 'room-1-square',
  name: 'Square',
  description: '',
  exits: [],
  hotspots: [],
  slots: DEFAULT_SLOTS.map((s) => ({ id: s.id, characterId: s.id === 'right' ? tamsin.id : null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [],
  background: { prompt: 'square', scars: [], variants: { portrait: { assetId: 'bg-portrait', scars: [] }, landscape: null } },
  createdTurn: 0,
  createdAct: 1,
  visits: 1,
  usedHotspotIds: [],
}
const base = {
  status: 'ready' as const,
  error: null,
  adventure: adventureDoc(),
  room,
  characters: [tamsin],
  fallen: [] as Character[],
  castRoomId: 'room-1-square',
  turns: [turnRecord(3)],
}
const live = { ...base }
vi.mock('../hooks/useAdventureLive', () => ({ useAdventureLive: () => live }))
vi.mock('../auth/authContext', () => ({ useAuth: () => ({ user: { uid: 'user-1' }, loading: false }) }))
vi.mock('../hooks/useSaves', () => ({ useSaves: () => ({ saves: [{ id: 'adv-1' }], loading: false, error: null }) }))

const { GameScreen } = await import('./GameScreen')

const rect = HTMLElement.prototype.getBoundingClientRect
beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: 390, height: 844, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 844, toJSON: () => ({}) })
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = rect
})
beforeEach(() => {
  resetAssetCache()
  resetThemeCache()
  resetClipCache()
  firestoreMock.reset()
  tradeItem.mockReset()
  takeTurn.mockReset()
  localStorage.clear()
  Object.assign(live, base)
})

async function open() {
  const view = render(<GameScreen adventureId="adv-1" />)
  act(() => {
    firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
    firestoreMock.emit(`assets/sprite-${tamsin.id}`, assetDoc(`sprite-${tamsin.id}`))
  })
  await act(async () => {})
  return view
}

describe('M21: trading on the game screen', () => {
  it('opens from the Trade chip, buys through tradeItem (no story turn), and waits for the save', async () => {
    tradeItem.mockResolvedValue({ n: 4, status: 'accepted', reason: null, narration: 'You buy Brass Lamp from Tamsin for 6 gold.' })
    const view = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Trade with Tamsin' }))
    const panel = screen.getByRole('dialog', { name: 'Trade with Tamsin' })
    const price = buyPrice(6, 0)
    await userEvent.click(within(panel).getByRole('button', { name: `Buy Brass Lamp for ${price} gold` }))
    expect(tradeItem).toHaveBeenCalledExactlyOnceWith({ adventureId: 'adv-1', action: { kind: 'buy', traderId: tamsin.id, itemId: lamp.id }, orientation: 'portrait' })
    expect(takeTurn).not.toHaveBeenCalled()
    // Answered, but the save is not on screen yet: the panel waits (no second buy of a stale offer).
    await act(async () => {})
    expect(within(panel).getByTestId('trade-pending')).toBeVisible()
    expect(within(panel).getByRole('button', { name: /^Buy Brass Lamp/ })).toBeDisabled()

    // The save arrives: the lamp is in the hotbar, the gold is down, the trader's stock is empty.
    const hotbar = [...live.adventure.player.hotbar]
    hotbar[0] = lamp
    live.adventure = { ...live.adventure, logSeq: 5, player: { ...live.adventure.player, gold: 10 - price, hotbar } }
    live.characters = [{ ...tamsin, inventory: [] }]
    view.rerender(<GameScreen adventureId="adv-1" />)
    const after = screen.getByRole('dialog', { name: 'Trade with Tamsin' })
    expect(within(after).queryByTestId('trade-pending')).toBeNull()
    expect(within(after).getByRole('img', { name: `Your gold ${10 - price}` })).toBeVisible()
    expect(within(after).getByText('Tamsin has nothing left to sell.')).toBeVisible()
    expect(within(after).getAllByTestId('trade-own')[0]).toHaveTextContent('Brass Lamp')
    await userEvent.click(within(after).getByRole('button', { name: 'Close trade' }))
    expect(screen.queryByRole('dialog', { name: 'Trade with Tamsin' })).toBeNull()
  })

  it('a refused trade says why in the panel and changes nothing', async () => {
    tradeItem.mockResolvedValue({ n: null, status: 'rejected', reason: 'not enough gold', narration: "That didn't work: not enough gold: Brass Lamp costs 6 and you have 5." })
    live.adventure = adventureDoc({ player: { ...adventureDoc().player, gold: 6 } })
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Trade with Tamsin' }))
    await userEvent.click(screen.getByRole('button', { name: /^Buy Brass Lamp/ }))
    expect(await screen.findByTestId('trade-note')).toHaveTextContent("That didn't work: not enough gold: Brass Lamp costs 6 and you have 5.")
    expect(screen.getByRole('button', { name: /^Buy Brass Lamp/ })).toBeEnabled()
  })
})
