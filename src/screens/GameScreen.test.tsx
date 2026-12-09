import { DEFAULT_SLOTS, type Character, type ResolvedEvent, type Room } from '@adventure/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { attackEvent, combatState, dagger, enemy, potion, sword } from '../test/combatFixtures'
import { adventureDoc, objective, turnRecord } from '../test/fixtures'
import { rememberNewAdventure } from '../lib/newGame'
import { firestoreMock } from '../test/firestoreMock'
import { REVEAL_TIMEOUT_MS } from '../lib/sceneGate'
import { resetAssetCache } from '../hooks/useAsset'
import { resetThemeCache } from '../hooks/useThemes'
import { resetClipCache } from '../lib/audio/clipCache'

// The mocked steps answer with a log entry the screen already has (n below its logSeq): M20 keeps a
// step pending until its save is on screen (GameScreen.m20.test.tsx covers that wait).
vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../lib/orientation', () => ({ useOrientation: () => 'portrait' }))
const takeTurn = vi.fn<(req: unknown) => Promise<{ n: number; turn: number; narration: string; status: 'active' }>>(async () => ({ n: 0, turn: 4, narration: 'ok', status: 'active' }))
const craftItems = vi.fn<(req: unknown) => Promise<unknown>>(async () => ({ status: 'crafted', n: 0, itemId: 'item-9-grapple', itemName: 'Grapple', cached: false, reason: null, narration: 'ok' }))
const playerAction = vi.fn<(req: unknown) => Promise<unknown>>(async () => ({ n: 0, status: 'accepted', reason: null, narration: 'ok' }))
vi.mock('../api', () => ({
  takeTurn: (req: unknown) => takeTurn(req),
  craftItems: (req: unknown) => craftItems(req),
  playerAction: (req: unknown) => playerAction(req),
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
  hotspots: [{ id: 'lever', label: 'rusty lever', kind: 'feature', targetId: null, portrait: { x: 0.45, y: 0.3, w: 0.1, h: 0.08 }, landscape: { x: 0.45, y: 0.3, w: 0.1, h: 0.1 } }],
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
const quill = () => ({ ...mira, id: 'char-2-quill', name: 'Pedlar Quill', sprite: { prompt: 'q', assetId: 'sprite-quill', variants: [], activeVariant: null } }) as unknown as Character
const spoke: ResolvedEvent = { type: 'character_spoke', summary: '', characterId: mira.id, name: 'Mira', line: 'Lost, are we?', emotion: null, toneHint: '', to: 'player', toName: null }
const live = {
  status: 'ready' as const,
  error: null,
  adventure: adventureDoc(),
  room,
  characters: [mira],
  fallen: [] as Character[],
  castRoomId: 'room-1-square',
  turns: [turnRecord(3, { events: [spoke] })],
}
vi.mock('../hooks/useAdventureLive', () => ({ useAdventureLive: () => live }))
// M7 ending flow: the signed-in user, their saves and the whole-story recap.
vi.mock('../auth/authContext', () => ({ useAuth: () => ({ user: { uid: 'user-1' }, loading: false }) }))
const savesState = { saves: [{ id: 'adv-1' }], loading: false, error: null }
vi.mock('../hooks/useSaves', () => ({ useSaves: () => savesState }))
const recapState = {
  status: 'ready' as const,
  error: null,
  recap: { turns: [], rooms: {}, characters: {}, stats: { turns: 5, rooms: 3, characters: 2, fights: 1, crafts: 0, deaths: 3 }, epilogue: '' },
}
vi.mock('../hooks/useRecap', () => ({ useRecap: () => recapState }))

const { GameScreen } = await import('./GameScreen')
const api = await import('../api')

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
})

/**
 * The scene's pictures arrive (M10: the game screen waits behind its loading screen until the
 * background and every sprite are ready and decoded; the test decoder resolves at once).
 */
async function emitPictures() {
  act(() => {
    firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
    for (const c of [...live.characters, ...live.fallen]) if (c.sprite.assetId) firestoreMock.emit(`assets/${c.sprite.assetId}`, assetDoc(c.sprite.assetId, {}, 'sprite'))
  })
  await act(async () => {})
}

async function open() {
  const view = render(<GameScreen adventureId="adv-1" />)
  await emitPictures()
  return view
}

describe('GameScreen scene interactions (M4)', () => {
  it('Reply on a speech bubble addresses the next typed line to that character', async () => {
    await open()
    expect(screen.getByTestId('speech-bubble')).toHaveTextContent('Lost, are we?')
    await userEvent.click(screen.getByRole('button', { name: 'Reply to Mira' }))
    const input = screen.getByLabelText('Say something to Mira')
    expect(input).toHaveFocus()
    expect(screen.getByTestId('addressee')).toHaveTextContent('Talking to Mira')
    await userEvent.type(input, 'Not at all.{Enter}')
    await waitFor(() => expect(takeTurn).toHaveBeenCalled())
    expect(takeTurn.mock.calls[0]![0]).toEqual({ adventureId: 'adv-1', text: 'Not at all.', orientation: 'portrait', expectedTurn: 3, via: { kind: 'reply', characterId: mira.id } })
    await waitFor(() => expect(screen.queryByTestId('addressee')).toBeNull()) // cleared after the turn

    // Without an addressee, typed text is a plain turn.
    await userEvent.type(screen.getByLabelText('Your action'), 'look{Enter}')
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(2))
    expect(takeTurn.mock.calls[1]![0]).not.toHaveProperty('via')
  })

  it('a hotspot tap and a character Examine are submitted as turns marked with their source', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Look for things to examine' }))
    fireEvent.click(screen.getByRole('button', { name: 'I examine the rusty lever' }), { detail: 1 })
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(1))
    expect(takeTurn.mock.calls[0]![0]).toMatchObject({ text: 'I examine the rusty lever', via: { kind: 'hotspot', hotspotId: 'lever' } })

    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    expect(screen.getByRole('dialog', { name: 'Mira' })).toHaveTextContent('Friendly')
    await userEvent.click(screen.getByRole('button', { name: 'Examine' }))
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(2))
    expect(takeTurn.mock.calls[1]![0]).toMatchObject({ text: 'I take a closer look at Mira', via: { kind: 'examine', characterId: mira.id } })

    // Talk from the card prepares an addressed reply.
    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    await userEvent.click(screen.getByRole('button', { name: 'Talk' }))
    expect(screen.getByLabelText('Say something to Mira')).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Stop talking to Mira' }))
    expect(screen.getByLabelText('Your action')).toBeInTheDocument()
  })

  it('a dismissed bubble stays closed', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: "Dismiss Mira's words" }))
    expect(screen.queryByTestId('speech-bubble')).toBeNull()
  })
})

describe('GameScreen select-to-use and crafting (M5)', () => {
  const tool = (id: string, name: string) => ({
    id,
    name,
    description: '',
    class: 'tool' as const,
    tags: [],
    attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 0, keyId: null },
    sprite: { prompt: name, assetId: null },
    origin: 'start' as const,
    createdTurn: 0,
    clamped: false,
  })
  beforeEach(() => {
    live.adventure.player.hotbar = live.adventure.player.hotbar.map((_, i) => (i === 0 ? tool('item-1-rope', 'Coil of Rope') : i === 1 ? tool('item-2-hook', 'Rusty Hook') : null))
    craftItems.mockClear()
  })

  it('a selected item is used by the next typed line, a hotspot tap, or Use on a character card', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    expect(screen.getByTestId('item-panel')).toHaveTextContent('Coil of Rope')
    expect(screen.queryByTestId('using-item')).toBeNull() // the panel shows the selection; no extra chip
    await userEvent.type(screen.getByLabelText('What you do with the Coil of Rope'), 'lasso the chimney{Enter}')
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(1))
    expect(takeTurn.mock.calls[0]![0]).toMatchObject({ text: 'lasso the chimney', via: { kind: 'use', itemId: 'item-1-rope' } })
    await waitFor(() => expect(screen.queryByTestId('item-panel')).toBeNull()) // used: deselected

    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    await userEvent.click(screen.getByRole('button', { name: 'Look for things to examine' }))
    fireEvent.click(screen.getByRole('button', { name: 'I use the Coil of Rope on the rusty lever' }), { detail: 1 })
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(2))
    expect(takeTurn.mock.calls[1]![0]).toMatchObject({ text: 'I use the Coil of Rope on the rusty lever', via: { kind: 'use', itemId: 'item-1-rope', hotspotId: 'lever', tap: true } })

    await userEvent.click(screen.getByRole('button', { name: 'Rusty Hook' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use Rusty Hook on Mira' }))
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(3))
    expect(takeTurn.mock.calls[2]![0]).toMatchObject({ text: 'I use the Rusty Hook on Mira', via: { kind: 'use', itemId: 'item-2-hook', characterId: mira.id, tap: true } })
  })

  it('free text without a selection stays a plain turn; Combine sends both items to craftItems', async () => {
    await open()
    await userEvent.type(screen.getByLabelText('Your action'), 'I wedge the hook in the gears{Enter}')
    await waitFor(() => expect(takeTurn).toHaveBeenCalledTimes(1))
    expect(takeTurn.mock.calls[0]![0]).not.toHaveProperty('via')

    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    await userEvent.click(screen.getByRole('button', { name: 'Combine…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Rusty Hook' }))
    await userEvent.click(screen.getByRole('button', { name: 'Combine' }))
    await waitFor(() => expect(craftItems).toHaveBeenCalledTimes(1))
    expect(craftItems.mock.calls[0]![0]).toEqual({ adventureId: 'adv-1', itemIdA: 'item-1-rope', itemIdB: 'item-2-hook', orientation: 'portrait' })
  })
})

describe('GameScreen combat (M6)', () => {
  const ghoul = enemy('char-5-ghoul', 'Ghoul', { slotId: DEFAULT_SLOTS[1]!.id })
  const rat = enemy('char-6-rat', 'Rat', { slotId: DEFAULT_SLOTS[2]!.id })
  const original = { ...live }
  const fightRoom: Room = { ...room, slots: room.slots.map((s, i) => ({ ...s, characterId: [mira.id, ghoul.id, rat.id][i] ?? null })) }
  function fight(over: Partial<ReturnType<typeof adventureDoc>> = {}) {
    const adv = adventureDoc({ combat: combatState([ghoul.id, rat.id], { round: 2 }), ...over })
    adv.player.hotbar = adv.player.hotbar.map((_, i) => [sword, dagger, potion][i] ?? null)
    Object.assign(live, { adventure: adv, room: fightRoom, characters: [mira, ghoul, rat], turns: [turnRecord(5)] })
  }
  beforeEach(() => playerAction.mockClear())
  afterEach(() => Object.assign(live, original))

  it('combat controls replace the player panel; HP and the fight badge sit in the header', async () => {
    fight()
    await open()
    expect(screen.getByTestId('combat-badge')).toHaveTextContent('Fight · R2')
    expect(screen.getByTestId('player-hp')).toHaveTextContent('14/20')
    // M11: one player health bar, the header's, in combat too.
    expect(screen.getAllByLabelText(/^Your health|^Health/)).toEqual([screen.getByTestId('player-hp')])
    expect(screen.getByTestId('combat-controls')).toBeInTheDocument()
    expect(screen.queryByText('10 gold')).toBeNull()
    // Enemy HP plates over the scene; the name plates then leave HP out.
    // M20: each plate also shows the enemy's defence (10 + armour 0 + agility 1).
    expect(screen.getAllByTestId('enemy-hp').map((p) => p.textContent)).toEqual(['8/811', '8/811'])
  })

  it('tap an enemy sprite to target it; Attack swings the best weapon or the selected hotbar item', async () => {
    fight()
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Target Rat' }))
    expect(screen.getByRole('radio', { name: /Rat/ })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }))
    await waitFor(() => expect(playerAction).toHaveBeenCalledTimes(1))
    expect(playerAction.mock.calls[0]![0]).toEqual({ adventureId: 'adv-1', action: { kind: 'combat_attack', targetId: rat.id, itemId: sword.id }, orientation: 'portrait' })

    await userEvent.click(screen.getByRole('button', { name: 'Dagger' }))
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('Attack Rat with Dagger')
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }))
    await waitFor(() => expect(playerAction).toHaveBeenCalledTimes(2))
    expect(playerAction.mock.calls[1]![0]).toMatchObject({ action: { kind: 'combat_attack', targetId: rat.id, itemId: dagger.id } })

    // Talking still works on non-enemies: Mira's sprite opens her card.
    await userEvent.click(screen.getByRole('button', { name: 'Mira: talk or examine' }))
    expect(screen.getByRole('dialog', { name: 'Mira' })).toBeInTheDocument()
  })

  it('a weapon picked for the fight is deselected when the fight ends', async () => {
    fight()
    const view = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Dagger' }))
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('with Dagger')
    expect(screen.queryByTestId('item-panel')).toBeNull() // the combat controls show it instead
    live.adventure = { ...live.adventure, combat: null }
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(screen.queryByTestId('item-panel')).toBeNull()
    expect(screen.getByLabelText('Your action')).toBeInTheDocument()
  })

  it('hit marks only for entries that arrive while playing (not when a save opens)', async () => {
    fight()
    live.turns = [turnRecord(5, { events: [attackEvent('hit', { targetId: ghoul.id })] })]
    const view = await open()
    expect(screen.queryByTestId('hit-mark')).toBeNull()
    live.turns = [...live.turns, turnRecord(6, { events: [attackEvent('crit', { targetId: ghoul.id }), attackEvent('miss', { attackerId: ghoul.id, targetId: 'player' })] })]
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(screen.getAllByTestId('hit-mark').map((m) => m.dataset.kind)).toEqual(['crit', 'miss'])
    expect(document.querySelector(`[data-character-id="${ghoul.id}"] .hit-shake`)).not.toBeNull()
  })

  it('a death with lives left shows the checkpoint screen once', async () => {
    fight({ combat: null })
    live.turns = [
      turnRecord(5, {
        events: [
          { type: 'player_died', summary: '', deaths: 1, livesLeft: 2, cause: 'Struck down by the Ghoul', kind: 'died' },
          { type: 'checkpoint_restored', summary: '', roomId: 'room-1-square', hp: 20 },
        ],
      }),
    ]
    await open()
    expect(screen.getByRole('dialog', { name: 'You fell' })).toHaveTextContent('2 of 3 lives left')
    await userEvent.click(screen.getByRole('button', { name: 'Get up' }))
    expect(screen.queryByRole('dialog', { name: 'You fell' })).toBeNull()
  })

  it('victory: the fight-over card offers the dropped loot', async () => {
    const fang = { ...dagger, id: 'item-9-fang', name: 'Lurker Fang' }
    fight({ combat: null })
    Object.assign(live, {
      room: { ...room, groundItems: [fang] }, // the fallen free their slot but are drawn there
      fallen: [{ ...ghoul, status: 'defeated' }],
      characters: [mira],
      turns: [
        turnRecord(5, {
          events: [
            { type: 'character_defeated', summary: '', characterId: ghoul.id, name: 'Ghoul', droppedItemIds: [fang.id] },
            { type: 'combat_ended', summary: '', outcome: 'victory', enemyIds: [ghoul.id] },
          ],
        }),
      ],
    })
    await open()
    expect(screen.getByTestId('fight-over')).toHaveTextContent('Victory!')
    expect(document.querySelector(`[data-character-id="${ghoul.id}"]`)).toHaveAttribute('data-state', 'defeated')
    await userEvent.click(screen.getByRole('button', { name: 'Take Lurker Fang' }))
    await waitFor(() => expect(playerAction).toHaveBeenCalledTimes(1))
    expect(playerAction.mock.calls[0]![0]).toMatchObject({ action: { kind: 'pick_up', itemId: fang.id } })
  })

  it('final defeat: the end screen, then the story stays readable and read-only', async () => {
    fight({ combat: null, status: 'ended', ending: { outcome: 'defeat', summary: 'Lost in the dark.', turn: 5 } })
    live.turns = [turnRecord(5, { events: [{ type: 'adventure_ended', summary: '', outcome: 'defeat', epilogue: 'Lost in the dark.', turn: 5 }], narration: 'You fall, and the dark keeps you.' })]
    await open()
    const end = await screen.findByTestId('ending-screen')
    expect(end).toHaveAttribute('data-outcome', 'defeat')
    expect(screen.getByTestId('end-title')).toHaveTextContent('Defeated')
    expect(screen.getByTestId('epilogue')).toHaveTextContent('You fall, and the dark keeps you.')
    expect(screen.getByTestId('end-stats')).toHaveTextContent('places3')
    await userEvent.click(screen.getByRole('button', { name: 'Read the story' }))
    expect(screen.queryByTestId('ending-screen')).toBeNull()
    expect(screen.getByTestId('ended-card')).toHaveTextContent('defeated')
    expect(screen.queryByLabelText('Your action')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Attack' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Reply/ })).toBeNull()
    expect(screen.getByTestId('progress-cue')).toHaveAccessibleName('The story has ended')
    // The ending can be opened again from the card.
    await userEvent.click(screen.getByRole('button', { name: 'See the ending' }))
    expect(screen.getByTestId('ending-screen')).toBeInTheDocument()
  })

  it('a finished save: the end screen and the ended card open the storybook (M15)', async () => {
    fight({ combat: null, status: 'ended', ending: { outcome: 'victory', summary: 'The bell rang.', turn: 30 } })
    window.location.hash = '#/play/adv-1'
    render(<GameScreen adventureId="adv-1" />)
    await emitPictures()
    const end = await screen.findByTestId('ending-screen')
    expect(end).toHaveAttribute('data-outcome', 'victory')
    await userEvent.click(screen.getByRole('button', { name: 'Storybook' }))
    expect(window.location.hash).toBe('#/story/adv-1/from-ending')
    await userEvent.click(screen.getByRole('button', { name: 'Read the story' }))
    expect(screen.getByTestId('ended-card')).toHaveTextContent('open its storybook')
    expect(screen.getByRole('link', { name: 'Storybook' })).toHaveAttribute('href', '#/story/adv-1/from-ending')
    window.location.hash = ''
  })
})

describe('GameScreen scene gate and used hotspots (M10)', () => {
  const original = { ...live }
  const quill = { ...mira, id: 'char-2-quill', name: 'Pedlar Quill', sprite: { prompt: 'q', assetId: 'sprite-quill', variants: [], activeVariant: null } } as unknown as Character
  const quillSpoke: ResolvedEvent = { ...spoke, characterId: quill.id, name: 'Pedlar Quill', line: 'Customers first!' } as ResolvedEvent
  afterEach(() => {
    Object.assign(live, original)
    vi.useRealTimers()
  })

  it('one loading screen until the background, every sprite and the starting icons are decoded', async () => {
    const adv = adventureDoc()
    adv.player.hotbar = adv.player.hotbar.map((_, i) => (i === 0 ? { ...sword, sprite: { prompt: 'sword', assetId: 'icon-sword' } } : null))
    Object.assign(live, { adventure: adv })
    render(<GameScreen adventureId="adv-1" />)
    expect(screen.getByTestId('loading-screen')).toHaveTextContent('Opening your adventure…')
    expect(screen.queryByLabelText('Your action')).toBeNull()
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/sprite-mira', assetDoc('sprite-mira', {}, 'sprite'))
    })
    await act(async () => {})
    // The hotbar icon is still being drawn: no game screen yet (icons are never seen generating on first load).
    expect(screen.getByTestId('loading-screen')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', String(Math.round((2 / 3) * 100)))
    act(() => firestoreMock.emit('assets/icon-sword', assetDoc('icon-sword', {}, 'item_icon')))
    await act(async () => {})
    expect(screen.queryByTestId('loading-screen')).toBeNull()
    expect(screen.getByLabelText('Your action')).toBeInTheDocument()
    expect(document.querySelector('.shimmer')).toBeNull()
    expect(screen.getByRole('button', { name: 'Short Sword' }).querySelector('img')).toHaveClass('opacity-100') // decoded: shown at once
  })

  it('a picture that failed (or hit the daily limit) counts as settled: the game never waits on it', async () => {
    render(<GameScreen adventureId="adv-1" />)
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait', { status: 'deferred' }))
      firestoreMock.emit('assets/sprite-mira', assetDoc('sprite-mira', { status: 'failed' }, 'sprite'))
    })
    await act(async () => {})
    expect(screen.queryByTestId('loading-screen')).toBeNull()
    expect(screen.getByText(/Daily picture limit reached/)).toBeInTheDocument()
    expect(screen.getByTestId('sprite-silhouette')).toBeInTheDocument() // a still silhouette, no shimmer
  })

  it('a picture that never answers is waited for at most REVEAL_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    render(<GameScreen adventureId="adv-1" />)
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
    await act(async () => {})
    expect(screen.getByTestId('loading-screen')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(REVEAL_TIMEOUT_MS - 1000))
    expect(screen.getByTestId('loading-screen')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.queryByTestId('loading-screen')).toBeNull()
    // Mira's picture is still missing: her name plate stands there, but no bubble before her sprite.
    expect(screen.getByRole('figure', { name: 'Mira' })).toBeInTheDocument()
    expect(screen.queryByTestId('speech-bubble')).toBeNull()
    act(() => firestoreMock.emit('assets/sprite-mira', assetDoc('sprite-mira', {}, 'sprite')))
    await act(async () => {})
    expect(screen.getByTestId('speech-bubble')).toHaveTextContent('Lost, are we?')
  })

  it('someone arriving: the old scene stays (inputs off, the new entry held) until their sprite is ready, then all at once', async () => {
    const view = await open()
    const arrived = turnRecord(4, { input: { kind: 'text', text: 'I want to trade', ref: null, to: null, item: null }, events: [quillSpoke] })
    Object.assign(live, {
      room: { ...room, slots: room.slots.map((s, i) => ({ ...s, characterId: [mira.id, quill.id][i] ?? null })) },
      characters: [mira, quill],
      turns: [...live.turns, arrived],
      adventure: { ...live.adventure, logSeq: 5, turn: 4 },
    })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'loading')
    expect(screen.queryByRole('figure', { name: 'Pedlar Quill' })).toBeNull()
    expect(screen.getByTestId('speech-bubble')).toHaveTextContent('Lost, are we?') // the old scene's bubble
    expect(screen.getByTestId('log-pending')).toHaveTextContent('I want to trade') // still "being played"
    expect(document.querySelector('button[type=submit]')).toBeDisabled()
    expect(screen.getByTestId('scene-veil')).toBeInTheDocument()
    act(() => firestoreMock.emit('assets/sprite-quill', assetDoc('sprite-quill', {}, 'sprite')))
    await act(async () => {})
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'shown')
    expect(screen.queryByTestId('scene-veil')).toBeNull()
    expect(screen.getByRole('figure', { name: 'Pedlar Quill' }).querySelector('img')).toHaveAttribute('data-layer', 'shown') // decoded: no placeholder frame
    expect(screen.getByTestId('speech-bubble')).toHaveTextContent('Customers first!')
    expect(screen.queryByTestId('log-pending')).toBeNull()
  })

  it('a character met with their theme still being made: the scene waits for the theme (then music starts with the reveal)', async () => {
    const view = await open()
    const themed = { ...quill, status: 'active', role: 'merchant', themeId: 'theme-quill', themeVersion: 2, themeSongUrl: null } as unknown as Character
    Object.assign(live, {
      room: { ...room, slots: room.slots.map((s, i) => ({ ...s, characterId: [mira.id, themed.id][i] ?? null })) },
      characters: [mira, themed],
      turns: [...live.turns, turnRecord(4)],
    })
    view.rerender(<GameScreen adventureId="adv-1" />)
    act(() => {
      firestoreMock.emit('assets/sprite-quill', assetDoc('sprite-quill', {}, 'sprite'))
      firestoreMock.emit('themes/theme-quill', { id: 'theme-quill', status: 'generating', prompt: 'p', style: 's', model: 'm', version: 1, file: null, attempts: 1, error: null, claim: null, createdAtMs: 1, updatedAtMs: 1 })
    })
    await act(async () => {})
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'loading')
    act(() => firestoreMock.emit('themes/theme-quill', { id: 'theme-quill', status: 'failed', prompt: 'p', style: 's', model: 'm', version: 1, file: null, attempts: 3, error: 'x', claim: null, createdAtMs: 1, updatedAtMs: 1 }))
    await act(async () => {})
    // Failed counts as settled: no theme, but the scene goes on.
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'shown')
    expect(screen.getByRole('figure', { name: 'Pedlar Quill' })).toBeInTheDocument()
  })

  it('a used hotspot is hidden: at once when tapped, from the room after a reload, back if the turn fails', async () => {
    const view = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Look for things to examine' }))
    takeTurn.mockRejectedValueOnce({ code: 'functions/unavailable', message: 'The storyteller is unavailable right now.' })
    fireEvent.click(screen.getByRole('button', { name: 'I examine the rusty lever' }), { detail: 1 })
    expect(screen.queryByRole('button', { name: 'I examine the rusty lever' })).toBeNull() // hidden the moment it is tapped
    await waitFor(() => expect(screen.getByTestId('call-error')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Look for things to examine' }))
    expect(screen.getByRole('button', { name: 'I examine the rusty lever' })).toBeInTheDocument() // the turn failed: offered again

    // The server marked it used (takeTurn): gone for good, and the Look button with it (no other hotspot).
    Object.assign(live, { room: { ...room, usedHotspotIds: ['lever'] } })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'I examine the rusty lever' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Look for things/ })).toBeNull()
  })
})

describe('GameScreen: nothing half-loaded (M14)', () => {
  const original = { ...live }
  afterEach(() => {
    Object.assign(live, original)
    vi.mocked(api.speakLine).mockReset()
    vi.mocked(api.speakLine).mockImplementation(async () => ({ status: 'unavailable', url: null, cached: false, resetsAtMs: null }))
  })

  it('a new adventure: title and opening to read while the pictures are drawn, then "Start playing"', async () => {
    rememberNewAdventure('adv-intro')
    const opening = 'Rain hammers the slate roofs of Hollowmere.\nSomewhere below, a bell that should be silent begins to ring.'
    Object.assign(live, { adventure: adventureDoc({ turn: 0, title: 'The Sunken Bell' }), turns: [turnRecord(0, { narration: opening })] })
    render(<GameScreen adventureId="adv-intro" />)
    const screenEl = screen.getByTestId('loading-screen')
    expect(screenEl).toHaveTextContent('The Sunken Bell')
    expect(screen.getByTestId('loading-intro')).toHaveTextContent('Rain hammers the slate roofs of Hollowmere.')
    expect(screen.getByTestId('loading-intro')).toHaveTextContent('a bell that should be silent begins to ring')
    expect(screen.getByRole('status')).toHaveTextContent('Painting the first scene…')
    expect(screen.queryByRole('button', { name: 'Start playing' })).toBeNull()
    await emitPictures()
    // Complete, but the game does not pull the text away mid-sentence: the player starts it.
    expect(screen.getByTestId('loading-intro')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('The first scene is ready.')
    const start = screen.getByRole('button', { name: 'Start playing' })
    expect(start).toHaveFocus()
    expect(screen.queryByLabelText('Your action')).toBeNull()
    await userEvent.click(start)
    expect(screen.queryByTestId('loading-screen')).toBeNull()
    // The opening stays as the first entry of the story log (not lost, shown once on this screen).
    expect(screen.getAllByTestId('log-narration')[0]).toHaveTextContent('Rain hammers the slate roofs')
    expect(screen.getAllByText(/Rain hammers the slate roofs/)).toHaveLength(1)
  })

  it('once started, coming back to the same new adventure (settings, saves list) does not ask again', async () => {
    rememberNewAdventure('adv-back')
    Object.assign(live, { adventure: adventureDoc({ turn: 0, logSeq: 3, title: 'The Sunken Bell' }), turns: [turnRecord(0, { narration: 'Rain.' })] })
    const first = render(<GameScreen adventureId="adv-back" />)
    await emitPictures()
    await userEvent.click(screen.getByRole('button', { name: 'Start playing' }))
    first.unmount()
    render(<GameScreen adventureId="adv-back" />)
    await emitPictures()
    expect(screen.queryByRole('button', { name: 'Start playing' })).toBeNull()
    expect(screen.queryByTestId('loading-screen')).toBeNull()
  })

  it('a just-made adventure reopened (a reload soon after) shows its opening but appears by itself', async () => {
    Object.assign(live, { adventure: adventureDoc({ turn: 0, logSeq: 1, updatedAtMs: Date.now(), title: 'The Sunken Bell' }), turns: [turnRecord(0, { narration: 'Rain on the roofs.' })] })
    render(<GameScreen adventureId="adv-reload" />)
    expect(screen.getByTestId('loading-intro')).toHaveTextContent('Rain on the roofs.')
    await emitPictures()
    expect(screen.queryByTestId('loading-screen')).toBeNull()
  })

  it('a reopened save shows no intro and appears by itself', async () => {
    render(<GameScreen adventureId="adv-1" />)
    expect(screen.queryByTestId('loading-intro')).toBeNull()
    await emitPictures()
    expect(screen.queryByTestId('loading-screen')).toBeNull()
  })

  it('a fight with someone not drawn yet: no fight controls, numbers or badge until the scene shows them', async () => {
    const view = await open()
    expect(screen.getByTestId('player-hp')).toHaveAttribute('aria-label', 'Your health 14 of 20')
    const champ = { ...quill(), id: 'char-3-champ', name: 'Pit Champion', role: 'enemy', hostile: true, sprite: { prompt: 'c', assetId: 'sprite-champ', variants: [], activeVariant: null } } as unknown as Character
    const adv = adventureDoc({ combat: combatState([champ.id]) })
    adv.player.stats.hp = 11
    Object.assign(live, {
      adventure: adv,
      room: { ...room, slots: room.slots.map((s, i) => ({ ...s, characterId: [mira.id, champ.id][i] ?? null })) },
      characters: [mira, champ],
      turns: [...live.turns, turnRecord(4, { input: { kind: 'text', text: 'I challenge the champion', ref: null, to: null, item: null } })],
    })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'loading')
    expect(screen.queryByTestId('combat-controls')).toBeNull()
    expect(screen.queryByTestId('enemy-hp')).toBeNull()
    expect(screen.getByTestId('player-hp')).toHaveAttribute('aria-label', 'Your health 14 of 20') // not ahead of the scene
    expect(screen.queryByTestId('combat-badge')).toBeNull()
    act(() => firestoreMock.emit('assets/sprite-champ', assetDoc('sprite-champ', {}, 'sprite')))
    await act(async () => {})
    expect(document.querySelector('[data-scene]')).toHaveAttribute('data-scene', 'shown')
    expect(screen.getByRole('figure', { name: 'Pit Champion' }).querySelector('img')).toHaveAttribute('data-layer', 'shown')
    expect(screen.getByTestId('combat-controls')).toBeInTheDocument()
    expect(screen.getByTestId('player-hp')).toHaveAttribute('aria-label', 'Your health 11 of 20')
  })

  it('the end screen opens complete: a veil while the whole story is read, then the screen with its numbers', async () => {
    const saved = { ...recapState }
    try {
      Object.assign(recapState, { status: 'loading', recap: null })
      Object.assign(live, {
        adventure: adventureDoc({ status: 'ended', ending: { outcome: 'victory', summary: 'The bell rings true.', turn: 5 } }),
        turns: [turnRecord(5, { events: [{ type: 'adventure_ended', summary: '', outcome: 'victory', epilogue: 'The bell rings true.', turn: 5 } as ResolvedEvent], narration: 'The bell rings true.' })],
      })
      const view = await open()
      expect(await screen.findByTestId('ending-veil')).toHaveTextContent('The story draws to a close…')
      expect(screen.queryByTestId('ending-screen')).toBeNull() // no "…" placeholders on show
      Object.assign(recapState, saved)
      view.rerender(<GameScreen adventureId="adv-1" />)
      expect(await screen.findByTestId('ending-screen')).toBeInTheDocument()
      expect(screen.queryByTestId('ending-veil')).toBeNull()
      expect(screen.getByTestId('end-stats')).not.toHaveTextContent('…')
    } finally {
      Object.assign(recapState, saved)
    }
  })

  it('with voices on, a bubble waits for its voice; a clip that cannot be had shows it anyway', async () => {
    const view = await open()
    let answer: (v: { status: 'unavailable'; url: null; cached: false; resetsAtMs: null }) => void = () => {}
    vi.mocked(api.speakLine).mockImplementationOnce(() => new Promise((r) => (answer = r)) as never)
    const again: ResolvedEvent = { ...spoke, line: 'Still here?' } as ResolvedEvent
    Object.assign(live, { turns: [...live.turns, turnRecord(4, { events: [again] })] })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(screen.getAllByTestId('log-speech').at(-1)).toHaveTextContent('Still here?') // the log has it at once
    expect(screen.queryByTestId('speech-bubble')).toBeNull() // the bubble waits for the voice
    await act(async () => answer({ status: 'unavailable', url: null, cached: false, resetsAtMs: null }))
    expect(screen.getByTestId('speech-bubble')).toHaveTextContent('Still here?')
  })
})

describe('GameScreen objectives (M11)', () => {
  const original = { ...live }
  afterEach(() => Object.assign(live, original))

  it('a journal button opens the journal (and focus comes back); old saves have none', async () => {
    Object.assign(live, { adventure: adventureDoc({ objectives: [objective()] }) })
    await open()
    const button = screen.getByRole('button', { name: 'Journal: your quests' })
    await userEvent.click(button)
    const dialog = screen.getByRole('dialog', { name: 'Journal' })
    expect(dialog).toHaveTextContent('Ring the sunken bell')
    expect(dialog).toHaveTextContent('Keep Mira alive')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Journal' })).toBeNull()
    expect(button).toHaveFocus()
    // No quest intro: this is not a new adventure.
    expect(screen.queryByTestId('quest-intro')).toBeNull()
  })

  it('old saves without objectives: no journal button', async () => {
    Object.assign(live, { adventure: adventureDoc({ objectives: [] }) })
    await open()
    expect(screen.queryByTestId('journal-button')).toBeNull()
  })

  it('a new adventure shows its main quest once, after the scene is revealed', async () => {
    rememberNewAdventure('adv-new')
    Object.assign(live, { adventure: adventureDoc({ turn: 0, objectives: [objective()] }) })
    const view = render(<GameScreen adventureId="adv-new" />)
    expect(screen.queryByTestId('quest-intro')).toBeNull() // behind the loading screen
    await emitPictures()
    expect(screen.queryByTestId('quest-intro')).toBeNull() // M14: still on the loading screen's intro
    await userEvent.click(screen.getByRole('button', { name: 'Start playing' }))
    const intro = await screen.findByTestId('quest-intro')
    expect(intro).toHaveTextContent('Ring the sunken bell')
    await userEvent.click(within(intro).getByRole('button', { name: 'Got it' }))
    expect(screen.queryByTestId('quest-intro')).toBeNull()
    view.unmount()
    render(<GameScreen adventureId="adv-new" />)
    await emitPictures()
    expect(screen.queryByTestId('quest-intro')).toBeNull() // once per adventure on this device
  })

  it('a quest change in a new entry raises a toast; entries already there when the game opened do not', async () => {
    const progress: ResolvedEvent = { type: 'objective_updated', summary: '', objectiveId: 'obj-1', objectiveKind: 'primary', change: 'progress', title: 'Ring the sunken bell', gateId: 'g1', detail: 'Find the bell rope' }
    Object.assign(live, { adventure: adventureDoc({ objectives: [objective()] }), turns: [turnRecord(3, { events: [progress] })] })
    const view = await open()
    expect(screen.queryAllByTestId('objective-toast')).toHaveLength(0)
    Object.assign(live, { turns: [turnRecord(3, { events: [progress] }), turnRecord(4, { events: [{ ...progress, detail: 'Reach the bell tower' }] })] })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    expect(screen.getAllByTestId('objective-toast').map((t) => t.textContent)).toEqual(['✓Reach the bell tower'])
  })
})

describe('GameScreen player view, notices and rejected input (M12)', () => {
  const original = { ...live }
  afterEach(() => Object.assign(live, original))

  it('the header holds gold and lives beside the health bar; Look, Journal and You sit together in the sheet', async () => {
    Object.assign(live, { adventure: adventureDoc({ objectives: [objective()] }) })
    await open()
    const status = screen.getByTestId('player-status')
    expect(within(status).getByTestId('player-gold')).toHaveTextContent('10')
    expect(within(status).getByTestId('player-gold')).toHaveAccessibleName('Gold 10')
    expect(within(status).getByTestId('player-lives')).toHaveAccessibleName('Lives 3 of 3')
    expect(within(status).getByTestId('player-hp')).toBeInTheDocument()
    const tools = screen.getByTestId('sheet-tools')
    expect(within(tools).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['look-button', 'journal-button', 'player-button'])
  })

  it('the player button opens the character sheet with every number explained; Escape closes it', async () => {
    await open()
    const button = screen.getByRole('button', { name: 'Traveller: your character' })
    await userEvent.click(button)
    const sheet = screen.getByRole('dialog', { name: 'Traveller' })
    expect(within(sheet).getByTestId('player-stat-health')).toHaveTextContent('14 / 20')
    expect(within(sheet).getByTestId('player-stat-might')).toHaveTextContent('+1')
    expect(within(sheet).getByTestId('player-stat-gold')).toHaveTextContent('10')
    expect(within(sheet).getByTestId('player-stat-lives')).toHaveTextContent('3 / 3')
    expect(within(sheet).getByTestId('player-stat-weapon')).toHaveTextContent('bare hands')
    expect(within(sheet).getByTestId('player-stat-wits')).toHaveTextContent(/noticing, persuading/)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Traveller' })).toBeNull()
    expect(button).toHaveFocus()
  })

  it('a rejected input shows the exact toast, keeps the typed text, and logs nothing', async () => {
    takeTurn.mockResolvedValueOnce({ n: null, turn: 3, narration: '', status: 'active', rejected: true } as never)
    await open()
    const input = screen.getByLabelText('Your action')
    await userEvent.type(input, 'I find a dragon hoard{Enter}')
    await waitFor(() => expect(screen.getAllByTestId('objective-toast').map((t) => t.textContent)).toContain('!Input rejected — please allow the storyteller to direct the story.'))
    expect(screen.getByLabelText('Your action')).toHaveValue('I find a dragon hoard')
  })

  it('a change in a new entry is a notice toast and a line under the entry; growth gets its own tone', async () => {
    const view = await open()
    const hurt: ResolvedEvent = { type: 'player_changed', summary: '', stat: 'hp', before: 14, after: 11, delta: -3, cause: 'the falling beam', kind: 'harm' }
    const grew: ResolvedEvent = { type: 'player_changed', summary: '', stat: 'might', before: 1, after: 2, delta: 1, cause: 'weeks of drills', kind: 'growth' }
    Object.assign(live, { turns: [...live.turns, turnRecord(4, { events: [hurt, grew] })] })
    view.rerender(<GameScreen adventureId="adv-1" />)
    await act(async () => {})
    const toasts = screen.getAllByTestId('objective-toast')
    expect(toasts.map((t) => [t.getAttribute('data-tone'), t.textContent])).toEqual([
      ['loss', '▼−3 health: the falling beam'],
      ['growth', '★You grew stronger: +1 might (weeks of drills)'],
    ])
    expect(screen.getAllByTestId('log-notice').map((n) => n.textContent)).toEqual(expect.arrayContaining(['−3 health: the falling beam']))
  })
})
