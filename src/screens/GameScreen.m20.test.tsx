import { DEFAULT_SLOTS, type Character, type Room } from '@adventure/shared'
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

// M20 on the game screen (desktop/tablet layout): no "another window" loading state, and a step is
// not over until its save has arrived (the ground-item double pick-up).
vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../lib/orientation', () => ({ useOrientation: () => 'portrait' }))
type Answer = { n: number | null; status: string; reason: string | null; narration: string }
const playerAction = vi.fn<(req: unknown) => Promise<Answer>>()
const takeTurn = vi.fn<(req: unknown) => Promise<unknown>>()
vi.mock('../api', () => ({
  takeTurn: (req: unknown) => takeTurn(req),
  craftItems: vi.fn<() => Promise<never>>(),
  playerAction: (req: unknown) => playerAction(req),
  ensureOrientation: vi.fn<() => Promise<{ changed: boolean }>>(async () => ({ changed: false })),
  retryAsset: vi.fn<() => Promise<never>>(),
  speakLine: vi.fn<() => Promise<unknown>>(async () => ({ status: 'unavailable', url: null, cached: false, resetsAtMs: null })),
  updateSettings: vi.fn<() => Promise<never>>(),
}))

const rope = item('item-5-rope', 'Coil of Rope', {}, 'tool')
const room: Room = {
  id: 'room-1-square',
  name: 'Square',
  description: '',
  exits: [],
  hotspots: [],
  slots: DEFAULT_SLOTS.map((s) => ({ id: s.id, characterId: null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [rope],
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
  characters: [] as Character[],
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
  playerAction.mockReset()
  takeTurn.mockReset()
  localStorage.clear()
  Object.assign(live, base)
})

async function open() {
  const view = render(<GameScreen adventureId="adv-1" />)
  act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
  await act(async () => {})
  return view
}

/** The live listeners deliver the saved step (a new adventure doc and room, as Firestore would). */
function saveArrives(view: ReturnType<typeof render>, fields: { adventure?: Partial<typeof base.adventure>; room?: Partial<Room> }) {
  live.adventure = { ...live.adventure, ...fields.adventure }
  if (fields.room) live.room = { ...live.room, ...fields.room }
  view.rerender(<GameScreen adventureId="adv-1" />)
}

describe('M20 item 8: a step is over only once its save is on screen', () => {
  it('reproduction: the pick-up answers before the listeners deliver it; the ground chip stays shut until they do', async () => {
    playerAction.mockResolvedValue({ n: 4, status: 'accepted', reason: null, narration: 'ok' })
    const view = await open()
    const chip = screen.getByRole('button', { name: 'Pick up Coil of Rope' })
    await userEvent.click(chip)
    expect(playerAction).toHaveBeenCalledTimes(1)
    // The server has answered; its writes have not reached this screen yet (slow network). Before
    // M20 the chip was live again here over the stale room, and a second tap answered "not on the
    // ground here" while the hotbar still looked empty.
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Pick up Coil of Rope' })).toBeDisabled()
    expect(screen.getByTestId('action-pending')).toHaveTextContent('Picking up')
    await userEvent.click(screen.getByRole('button', { name: 'Pick up Coil of Rope' }))
    expect(playerAction).toHaveBeenCalledTimes(1)

    // The save arrives: the rope is in the hotbar and off the ground, and the game is idle again.
    const hotbar = [...live.adventure.player.hotbar]
    hotbar[0] = rope
    saveArrives(view, { adventure: { logSeq: 5, player: { ...live.adventure.player, hotbar } }, room: { groundItems: [] } })
    expect(screen.queryByRole('button', { name: 'Pick up Coil of Rope' })).toBeNull()
    expect(screen.queryByTestId('action-pending')).toBeNull()
    expect(within(screen.getByTestId('hotbar')).getByRole('button', { name: /^Coil of Rope/ })).toBeVisible()
  })

  it('a refused pick-up (full hands) says why and leaves everything as it was', async () => {
    playerAction.mockResolvedValue({ n: null, status: 'rejected', reason: 'your hands are full', narration: "That didn't work: your hands are full." })
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Pick up Coil of Rope' }))
    expect(await screen.findByText("That didn't work: your hands are full.")).toBeVisible()
    expect(screen.getByRole('button', { name: 'Pick up Coil of Rope' })).toBeEnabled()
  })

  it('a turn is not over until its log entry arrives either (no "other window" in between)', async () => {
    let answer: (v: unknown) => void = () => {}
    takeTurn.mockImplementation(() => new Promise((r) => (answer = r)))
    const view = await open()
    await userEvent.type(screen.getByLabelText('Your action'), 'look around{Enter}')
    // While the server works the adventure carries its lock: this is our own turn, not another window's.
    saveArrives(view, { adventure: { lock: { token: 't', kind: 'turn', input: 'look around', startedAtMs: Date.now() } } })
    await act(async () => answer({ n: 4, turn: 4, narration: 'ok', status: 'active', rejected: false }))
    expect(screen.queryByText(/another window/i)).toBeNull()
    expect(screen.getByTestId('log-pending')).toHaveTextContent('look around')
    expect(screen.getByLabelText('Your action')).toBeEnabled()
    saveArrives(view, { adventure: { lock: null, logSeq: 5, turn: 4 } })
    live.turns = [turnRecord(3), turnRecord(4, { input: { kind: 'text', text: 'look around', ref: null, to: null, item: null } })]
    view.rerender(<GameScreen adventureId="adv-1" />)
    expect(screen.queryByTestId('log-pending')).toBeNull()
  })
})

describe('M20 item 1: no "another window" loading state', () => {
  it('a lock left by a step elsewhere shows nothing and blocks nothing; playing then says so as a warning toast', async () => {
    live.adventure = adventureDoc({ lock: { token: 't', kind: 'turn', input: 'elsewhere', startedAtMs: Date.now() } })
    const busy = Object.assign(new Error('Your previous action is still being played. Wait a moment.'), {
      code: 'functions/aborted',
      details: { reason: 'turn_in_progress' },
    })
    takeTurn.mockRejectedValue(busy)
    await open()
    expect(screen.queryByText(/another window/i)).toBeNull()
    expect(document.querySelector('[data-testid=scene] ~ * .animate-spin, [role=status] .animate-spin')).toBeNull()
    const input = screen.getByLabelText('Your action')
    expect(input).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Pick up Coil of Rope' })).toBeEnabled()
    await userEvent.type(input, 'wave{Enter}')
    const toast = await screen.findByText('Your previous action is still being played. Wait a moment.')
    expect(toast.closest('[data-tone]')).toHaveAttribute('data-tone', 'warn')
    expect(screen.queryByTestId('call-error')).toBeNull()
    expect(input).toHaveValue('wave') // kept to send again
  })
})
