import { DEFAULT_SLOTS, HOTBAR_SIZE, type Item, type Room } from '@adventure/shared'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { item } from '../test/combatFixtures'
import { adventureDoc, turnRecord } from '../test/fixtures'
import { firestoreMock } from '../test/firestoreMock'
import { resetAssetCache } from '../hooks/useAsset'
import { resetThemeCache } from '../hooks/useThemes'
import { resetClipCache } from '../lib/audio/clipCache'

// M22 on the game screen: Equip from the selected hotbar item and Remove on the You page go to
// playerAction (never takeTurn); the health bar shows the maximum with what is worn.
vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../lib/orientation', () => ({ useOrientation: () => 'landscape' }))
type Answer = { n: number | null; status: string; reason: string | null; narration: string }
const playerAction = vi.fn<(req: unknown) => Promise<Answer>>()
const takeTurn = vi.fn<(req: unknown) => Promise<unknown>>()
vi.mock('../api', () => ({
  takeTurn: (req: unknown) => takeTurn(req),
  playerAction: (req: unknown) => playerAction(req),
  tradeItem: vi.fn<() => Promise<never>>(),
  craftItems: vi.fn<() => Promise<never>>(),
  ensureOrientation: vi.fn<() => Promise<{ changed: boolean }>>(async () => ({ changed: false })),
  retryAsset: vi.fn<() => Promise<never>>(),
  speakLine: vi.fn<() => Promise<unknown>>(async () => ({ status: 'unavailable', url: null, cached: false, resetsAtMs: null })),
  updateSettings: vi.fn<() => Promise<never>>(),
}))

const ring: Item = { ...item('item-7-ring', 'Copper Ring', { value: 6 }, 'accessory'), wear: { slot: 'fingers', armor: 0, might: 0, agility: 0, wits: 0, maxHp: 2 } }
const room: Room = {
  id: 'room-1-square',
  name: 'Square',
  description: '',
  exits: [],
  hotspots: [],
  slots: DEFAULT_SLOTS.map((s) => ({ id: s.id, characterId: null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [],
  background: { prompt: 'square', scars: [], variants: { landscape: { assetId: 'bg-landscape', scars: [] }, portrait: null } },
  createdTurn: 0,
  createdAct: 1,
  visits: 1,
  usedHotspotIds: [],
}
const bar = (...items: Item[]) => Array.from({ length: HOTBAR_SIZE }, (_, i) => items[i] ?? null)
const base = {
  status: 'ready' as const,
  error: null,
  adventure: adventureDoc({ player: { ...adventureDoc().player, hotbar: bar(ring) } }),
  room,
  characters: [],
  fallen: [],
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
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1440, height: 900, x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 900, toJSON: () => ({}) })
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = rect
})
beforeEach(() => {
  resetAssetCache()
  resetThemeCache()
  resetClipCache()
  firestoreMock.reset()
  playerAction.mockReset()
  takeTurn.mockReset()
  localStorage.clear()
  Object.assign(live, base)
})

async function open() {
  const view = render(<GameScreen adventureId="adv-1" />)
  act(() => firestoreMock.emit('assets/bg-landscape', assetDoc('bg-landscape')))
  await act(async () => {})
  return view
}

describe('M22: wearing on the game screen', () => {
  it('Equip on the selected ring goes to playerAction; once saved, the health bar shows the worn maximum and the You page the ring', async () => {
    playerAction.mockResolvedValue({ n: 4, status: 'accepted', reason: null, narration: 'Ada puts on Copper Ring.' })
    const view = await open()
    await userEvent.click(screen.getByRole('button', { name: /^Copper Ring/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Equip Copper Ring (fingers)' }))
    expect(playerAction).toHaveBeenCalledExactlyOnceWith({ adventureId: 'adv-1', action: { kind: 'equip', itemId: ring.id }, orientation: 'landscape' })
    expect(takeTurn).not.toHaveBeenCalled()

    const p = live.adventure.player
    live.adventure = { ...live.adventure, logSeq: 5, player: { ...p, hotbar: bar(), equipment: { head: null, chest: null, hands: null, fingers: ring, legs: null, feet: null } } }
    view.rerender(<GameScreen adventureId="adv-1" />)
    expect(screen.getByTestId('player-hp')).toHaveAccessibleName(`Your health ${p.stats.hp} of ${p.stats.maxHp + 2}`)
    await userEvent.click(screen.getAllByTestId('player-button')[0]!)
    const sheet = screen.getByTestId('player-sheet')
    expect(within(sheet).getByRole('button', { name: 'Fingers: Copper Ring' })).toBeVisible()
  })

  it('Remove on the You page goes to playerAction; a refusal is shown in the sheet', async () => {
    playerAction.mockResolvedValue({ n: null, status: 'rejected', reason: 'full', narration: "That didn't work: your hands are full." })
    live.adventure = adventureDoc({ player: { ...adventureDoc().player, hotbar: bar(), equipment: { head: null, chest: null, hands: null, fingers: ring, legs: null, feet: null } } })
    await open()
    await userEvent.click(screen.getAllByTestId('player-button')[0]!)
    await userEvent.click(screen.getByRole('button', { name: 'Remove Copper Ring (back to your hotbar)' }))
    expect(playerAction).toHaveBeenCalledExactlyOnceWith({ adventureId: 'adv-1', action: { kind: 'unequip', slot: 'fingers' }, orientation: 'landscape' })
    expect(await screen.findByTestId('worn-refusal')).toHaveTextContent("That didn't work: your hands are full.")
  })
})
