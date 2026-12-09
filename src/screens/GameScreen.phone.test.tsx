import { DEFAULT_SLOTS, type Character, type ResolvedEvent, type Room } from '@adventure/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { adventureDoc, turnRecord } from '../test/fixtures'
import { firestoreMock } from '../test/firestoreMock'
import { resetAssetCache } from '../hooks/useAsset'
import { resetThemeCache } from '../hooks/useThemes'
import { resetClipCache } from '../lib/audio/clipCache'

// M16: the game screen in the phone layout (the predicate itself is tested in lib/m16.test.ts).
vi.mock('../lib/phoneLayout', () => ({ usePhoneLayout: () => true }))
// The mocked steps answer with a log entry the screen already has (n below its logSeq): M20 keeps a
// step pending until its save is on screen (GameScreen.m20.test.tsx covers that wait).
vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../lib/orientation', () => ({ useOrientation: () => 'portrait' }))
const takeTurn = vi.fn<(req: unknown) => Promise<{ n: number; turn: number; narration: string; status: 'active' }>>(async () => ({ n: 0, turn: 4, narration: 'ok', status: 'active' }))
vi.mock('../api', () => ({
  takeTurn: (req: unknown) => takeTurn(req),
  craftItems: vi.fn<() => Promise<never>>(),
  playerAction: vi.fn<() => Promise<unknown>>(async () => ({ n: 0, status: 'accepted', reason: null, narration: 'ok' })),
  ensureOrientation: vi.fn<() => Promise<{ changed: boolean }>>(async () => ({ changed: false })),
  retryAsset: vi.fn<() => Promise<never>>(),
  speakLine: vi.fn<() => Promise<unknown>>(async () => ({ status: 'unavailable', url: null, cached: false, resetsAtMs: null })),
  updateSettings: vi.fn<() => Promise<never>>(),
}))

const room: Room = {
  id: 'room-1-square',
  name: 'Square',
  description: '',
  exits: [],
  hotspots: [
    { id: 'lever', label: 'rusty lever', kind: 'feature', targetId: null, portrait: { x: 0.45, y: 0.3, w: 0.1, h: 0.08 }, landscape: { x: 0.45, y: 0.3, w: 0.1, h: 0.1 } },
    { id: 'well', label: 'old well', kind: 'feature', targetId: null, portrait: { x: 0.7, y: 0.55, w: 0.1, h: 0.08 }, landscape: { x: 0.7, y: 0.55, w: 0.1, h: 0.1 } },
  ],
  slots: DEFAULT_SLOTS.map((s, i) => ({ id: s.id, characterId: i === 0 ? 'char-1-mira' : null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [],
  background: { prompt: 'square', scars: [], variants: { portrait: { assetId: 'bg-portrait', scars: [] }, landscape: null } },
  createdTurn: 0,
  createdAct: 1,
  visits: 1,
  usedHotspotIds: [],
}
const mira = {
  id: 'char-1-mira',
  name: 'Mira',
  description: 'A lamplighter.',
  role: 'npc',
  attributes: { species: 'human', personality: '', goal: '' },
  trust: 30,
  hostile: false,
  stats: { hp: 8, maxHp: 8 },
  sprite: { prompt: 'm', assetId: 'sprite-mira', variants: [], activeVariant: null },
} as unknown as Character
const quill = { ...mira, id: 'char-2-quill', name: 'Pedlar Quill', sprite: { prompt: 'q', assetId: 'sprite-quill', variants: [], activeVariant: null } } as unknown as Character
const spoke: ResolvedEvent = { type: 'character_spoke', summary: '', characterId: mira.id, name: 'Mira', line: 'Lost, are we?', emotion: null, toneHint: '', to: 'player', toName: null }
const base = {
  status: 'ready' as const,
  error: null,
  adventure: adventureDoc(),
  room,
  characters: [mira],
  fallen: [] as Character[],
  castRoomId: 'room-1-square',
  turns: [turnRecord(3, { events: [spoke] })],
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
  takeTurn.mockClear()
  localStorage.clear()
  window.history.replaceState(null, '')
  Object.assign(live, base)
})

async function open() {
  const view = render(<GameScreen adventureId="adv-1" />)
  act(() => {
    firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
    firestoreMock.emit('assets/sprite-mira', assetDoc('sprite-mira', {}, 'sprite'))
  })
  await act(async () => {})
  return view
}

const transcript = () => screen.getByTestId('transcript')
const looking = () => document.querySelector('[data-looking]')!.getAttribute('data-looking')
/** Tap the picture itself (not a bubble, sprite or hotspot). */
const tapPicture = () => fireEvent.click(screen.getByTestId('scene-background'))

describe('GameScreen on a phone (M16)', () => {
  it('the scene alone, with the Story button; the transcript is a closed, full-screen dialog holding the rest', async () => {
    await open()
    expect(document.querySelector('[data-layout]')).toHaveAttribute('data-layout', 'phone')
    expect(transcript()).toHaveAttribute('role', 'dialog')
    expect(transcript()).toHaveAttribute('aria-modal', 'true')
    expect(transcript()).toHaveAttribute('data-open', 'false')
    expect(transcript()).toHaveAttribute('inert')
    // Header, input, hotbar and tools are inside it; no Look button and no log toggle on a phone.
    for (const id of ['player-status', 'hotbar', 'sound-button', 'player-button']) expect(within(transcript()).getByTestId(id)).toBeInTheDocument()
    expect(within(transcript()).getByLabelText('Your action')).toBeInTheDocument()
    expect(screen.queryByTestId('look-button')).toBeNull()
    expect(screen.queryByRole('button', { name: /Hide log|Show log/ })).toBeNull()
    expect(screen.getByTestId('transcript-bar')).toContainElement(screen.getByTestId('player-status'))

    await userEvent.click(screen.getByTestId('story-button'))
    expect(transcript()).toHaveAttribute('data-open', 'true')
    expect(transcript()).not.toHaveAttribute('inert')
    expect(transcript()).toHaveFocus()
    expect(screen.getByTestId('story-button')).toHaveAttribute('aria-expanded', 'true')
  })

  it('a tap on the picture toggles the highlights; bubbles and the Story button do not', async () => {
    await open()
    expect(screen.queryAllByTestId('hotspot')).toHaveLength(0)
    tapPicture()
    expect(looking()).toBe('true')
    expect(screen.getAllByTestId('hotspot')).toHaveLength(2)
    expect(document.querySelector('figure[data-highlighted=true]')).not.toBeNull()
    expect(localStorage.getItem('fyoa.lookHint')).toBe('1')
    fireEvent.click(screen.getByTestId('speech-text'))
    expect(looking()).toBe('true')
    tapPicture()
    expect(looking()).toBe('false')
    expect(screen.queryAllByTestId('hotspot')).toHaveLength(0)
    // A sprite is not a button until highlighted: tapping it is a tap on the picture.
    expect(screen.queryByRole('button', { name: 'Mira: talk or examine' })).toBeNull()
    fireEvent.click(screen.getByRole('figure', { name: 'Mira' }))
    expect(looking()).toBe('true')
    // Highlighted, it opens the card (and the highlights make way).
    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    expect(screen.getByRole('dialog', { name: 'Mira' })).toBeInTheDocument()
    expect(looking()).toBe('false')
  })

  it('M20: "back to the scene" is a button at the bottom, beside the input; the top bar has no chevron (pull-down still closes)', async () => {
    await open()
    await userEvent.click(screen.getByTestId('story-button'))
    const back = screen.getByTestId('scene-button')
    expect(back).toHaveAccessibleName('Back to the scene')
    expect(back).toHaveTextContent('Scene')
    expect(screen.getByTestId('transcript-bar')).not.toContainElement(back)
    expect(within(screen.getByTestId('transcript-bar')).queryByRole('button', { name: /scene/i })).toBeNull()
    // In the input's row, before the text box.
    const row = screen.getByLabelText('Your action').parentElement!
    expect(row).toContainElement(back)
    expect(row.firstElementChild).toBe(back)
    await userEvent.click(back)
    expect(transcript()).toHaveAttribute('data-open', 'false')
    // The pull-down on the top bar still closes it.
    await userEvent.click(screen.getByTestId('story-button'))
    const bar = screen.getByTestId('transcript-bar')
    fireEvent.touchStart(bar, { touches: [{ clientX: 100, clientY: 20 }] })
    fireEvent.touchEnd(bar, { changedTouches: [{ clientX: 104, clientY: 120 }] })
    expect(transcript()).toHaveAttribute('data-open', 'false')
  })

  it('a highlight puts its words in the input; sent unedited it is the hotspot (hidden on send), edited it is typed', async () => {
    await open()
    tapPicture()
    fireEvent.click(screen.getByRole('button', { name: 'I examine the rusty lever' }), { detail: 1 })
    expect(transcript()).toHaveAttribute('data-open', 'true')
    const input = screen.getByLabelText('Your action')
    expect(input).toHaveValue('I examine the rusty lever')
    expect(takeTurn).not.toHaveBeenCalled()
    // Still offered until the words are sent.
    tapPicture() // the transcript is open: the scene ignores taps
    await userEvent.click(screen.getByTestId('scene-button'))
    tapPicture()
    expect(screen.getByRole('button', { name: 'I examine the rusty lever' })).toBeInTheDocument()
    tapPicture()

    await userEvent.click(screen.getByTestId('story-button'))
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(1))
    expect(takeTurn.mock.calls[0]![0]).toMatchObject({ text: 'I examine the rusty lever', via: { kind: 'hotspot', hotspotId: 'lever' } })
    await waitFor(() => expect(input).toHaveValue(''))
    await userEvent.click(screen.getByTestId('scene-button'))
    tapPicture()
    expect(screen.queryByRole('button', { name: 'I examine the rusty lever' })).toBeNull() // used
    // The well, edited before sending: a typed turn, and the well stays.
    fireEvent.click(screen.getByRole('button', { name: 'I examine the old well' }), { detail: 1 })
    expect(screen.getByLabelText('Your action')).toHaveValue('I examine the old well')
    await userEvent.type(screen.getByLabelText('Your action'), ' twice{Enter}')
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(2))
    expect(takeTurn.mock.calls[1]![0]).toMatchObject({ text: 'I examine the old well twice' })
    expect(takeTurn.mock.calls[1]![0]).not.toHaveProperty('via')
    await userEvent.click(screen.getByTestId('scene-button'))
    tapPicture()
    expect(screen.getByRole('button', { name: 'I examine the old well' })).toBeInTheDocument()
  })

  it('Examine on a card puts its words in the input; Reply opens the transcript talking to them, input focused', async () => {
    await open()
    tapPicture()
    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    await userEvent.click(screen.getByRole('button', { name: 'Examine' }))
    expect(screen.getByLabelText('Your action')).toHaveValue('I take a closer look at Mira')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(1))
    expect(takeTurn.mock.calls[0]![0]).toMatchObject({ text: 'I take a closer look at Mira', via: { kind: 'examine', characterId: mira.id } })

    await userEvent.click(screen.getByTestId('scene-button'))
    await userEvent.click(screen.getByRole('button', { name: 'Reply to Mira' }))
    expect(transcript()).toHaveAttribute('data-open', 'true')
    expect(screen.getByLabelText('Say something to Mira')).toHaveFocus()
    expect(looking()).toBe('false')
  })

  it('Escape, the browser Back and a pull down on the top bar close it; Escape in a sheet over it closes only the sheet', async () => {
    await open()
    await userEvent.click(screen.getByTestId('story-button'))
    expect(window.history.state).toMatchObject({ fyoaTranscript: 'adv-1' })
    await userEvent.keyboard('{Escape}')
    expect(transcript()).toHaveAttribute('data-open', 'false')

    await userEvent.click(screen.getByTestId('story-button'))
    act(() => {
      window.history.replaceState(null, '')
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    })
    expect(transcript()).toHaveAttribute('data-open', 'false')

    await userEvent.click(screen.getByTestId('story-button'))
    const bar = screen.getByTestId('transcript-bar')
    fireEvent.touchStart(bar, { touches: [{ clientX: 100, clientY: 20 }] })
    fireEvent.touchEnd(bar, { changedTouches: [{ clientX: 104, clientY: 120 }] })
    expect(transcript()).toHaveAttribute('data-open', 'false')

    await userEvent.click(screen.getByTestId('story-button'))
    await userEvent.click(screen.getByTestId('player-button'))
    expect(screen.getByTestId('player-sheet')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('player-sheet')).toBeNull()
    expect(transcript()).toHaveAttribute('data-open', 'true')
  })

  it('someone arriving while the transcript is open cues the way back to the scene, until the player looks', async () => {
    const view = await open()
    await userEvent.click(screen.getByTestId('story-button'))
    expect(screen.getByTestId('scene-button')).toHaveAttribute('data-cue', '')
    Object.assign(live, { characters: [mira, quill], room: { ...room, slots: room.slots.map((s, i) => (i === 1 ? { ...s, characterId: quill.id } : s)) } })
    view.rerender(<GameScreen adventureId="adv-1" />)
    act(() => firestoreMock.emit('assets/sprite-quill', assetDoc('sprite-quill', {}, 'sprite')))
    await act(async () => {})
    expect(screen.getByRole('figure', { name: 'Pedlar Quill' })).toBeInTheDocument()
    expect(screen.getByTestId('scene-button')).toHaveAttribute('data-cue', 'arrival')
    expect(screen.getByTestId('scene-cue')).toHaveTextContent('Someone has arrived')
    await userEvent.click(screen.getByTestId('scene-cue'))
    expect(transcript()).toHaveAttribute('data-open', 'false')
    await userEvent.click(screen.getByTestId('story-button'))
    expect(screen.getByTestId('scene-button')).toHaveAttribute('data-cue', '')
  })
})
