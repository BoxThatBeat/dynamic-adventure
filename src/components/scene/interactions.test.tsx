import { DEFAULT_SLOTS, buyPrice, type Character, type Room } from '@adventure/shared'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpeechLine } from '../../lib/dialogue'
import { assetDoc } from '../../test/assetFixtures'
import { firestoreMock } from '../../test/firestoreMock'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))
vi.mock('../../api', () => ({ retryAsset: vi.fn<() => Promise<never>>() }))

const { Scene } = await import('./Scene')
const { SpeechBubbles } = await import('./SpeechBubbles')
const { HotspotLayer } = await import('./HotspotLayer')
const { CharacterCard } = await import('./CharacterCard')
const { resetAssetCache } = await import('../../hooks/useAsset')

const rect = HTMLElement.prototype.getBoundingClientRect
beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: 390, height: 844, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 844, toJSON: () => ({}) })
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = rect
})
beforeEach(() => {
  resetAssetCache()
  firestoreMock.reset()
})

const hotspots: Room['hotspots'] = [
  { id: 'lever', label: 'rusty lever', kind: 'feature', targetId: null, portrait: { x: 0.6, y: 0.15, w: 0.02, h: 0.02 }, landscape: { x: 0.6, y: 0.3, w: 0.1, h: 0.1 } },
  { id: 'gone', label: 'cropped thing', kind: 'feature', targetId: null, portrait: { x: 0, y: 0.3, w: 0.04, h: 0.1 }, landscape: { x: 0, y: 0, w: 0.1, h: 0.1 } },
]
const room: Room = {
  id: 'room-1-gate',
  name: 'Gate',
  description: '',
  exits: [],
  hotspots,
  slots: DEFAULT_SLOTS.map((s, i) => ({ id: s.id, characterId: i === 0 ? 'char-1-mira' : i === 1 ? 'char-2-joss' : null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [],
  background: { prompt: 'gate', scars: [], variants: { portrait: { assetId: 'bg-portrait', scars: [] }, landscape: null } },
  createdTurn: 0,
  createdAct: 1,
  visits: 1,
  usedHotspotIds: [],
}
const character = (id: string, name: string, over: Partial<Character> = {}) =>
  ({
    id,
    name,
    description: `${name} keeps the gate.`,
    role: 'npc',
    attributes: { species: 'human', personality: '', goal: '' },
    trust: 30,
    hostile: false,
    stats: { hp: 8, maxHp: 8 },
    sprite: { prompt: name, assetId: null, variants: [], activeVariant: null },
    inventory: [],
    ...over,
  }) as unknown as Character
const mira = character('char-1-mira', 'Mira')
const joss = character('char-2-joss', 'Joss', { role: 'merchant', trust: -40 })
const line = (characterId: string, name: string, text: string): SpeechLine => ({ key: `7:${characterId}`, n: 7, characterId, name, text, emotion: null, toName: null })
const slotOf = { 'char-1-mira': 'left', 'char-2-joss': 'right' }
const insets = { top: 78, bottom: 473 }

async function renderScene(children: React.ReactNode, below?: React.ReactNode, onCharacterSelect?: (c: Character) => void) {
  const view = render(
    <Scene room={room} characters={[mira, joss]} orientation="portrait" preset="fantasy" below={below} onCharacterSelect={onCharacterSelect}>
      {children}
    </Scene>,
  )
  act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
  await act(async () => {}) // let bubbles measure themselves
  return view
}

describe('speech bubbles', () => {
  it('shows each speaker with name, line, Reply and dismiss', async () => {
    const onReply = vi.fn<(arg?: unknown) => void>()
    const onDismiss = vi.fn<(arg?: unknown) => void>()
    await renderScene(<SpeechBubbles lines={[line(mira.id, 'Mira', 'Welcome back.'), line(joss.id, 'Joss', 'Buy something.')]} slotOf={slotOf} insets={insets} onReply={onReply} onDismiss={onDismiss} />)
    const bubbles = screen.getAllByTestId('speech-bubble')
    expect(bubbles.map((b) => b.getAttribute('aria-label'))).toEqual(['Mira says', 'Joss says'])
    expect(screen.getByText('Welcome back.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reply to Joss' }))
    expect(onReply).toHaveBeenCalledWith(joss.id)
    await userEvent.click(screen.getByRole('button', { name: "Dismiss Mira's words" }))
    expect(onDismiss).toHaveBeenCalledWith(`7:${mira.id}`)
  })

  it('M14: on a phone, three speakers all show their words in full; a fourth is a chip that opens on tap', async () => {
    const lines = [line('char-3-x', 'Ann', 'First.'), line(mira.id, 'Mira', 'Second.'), line(joss.id, 'Joss', 'Third.')]
    const slots = { ...slotOf, 'char-3-x': 'center-left', 'char-4-y': 'center-right' }
    const view = await renderScene(<SpeechBubbles lines={lines} slotOf={slots} insets={insets} onReply={vi.fn<(arg?: unknown) => void>()} onDismiss={vi.fn<(arg?: unknown) => void>()} />)
    expect(screen.getAllByTestId('speech-bubble')).toHaveLength(3)
    expect(screen.queryByTestId('speech-chip')).toBeNull()
    view.unmount()
    await renderScene(
      <SpeechBubbles lines={[line('char-4-y', 'Bo', 'Zeroth.'), ...lines]} slotOf={slots} insets={insets} onReply={vi.fn<(arg?: unknown) => void>()} onDismiss={vi.fn<(arg?: unknown) => void>()} />,
    )
    expect(screen.getAllByTestId('speech-bubble')).toHaveLength(3)
    await userEvent.click(screen.getByRole('button', { name: 'Show what Bo said' }))
    await act(async () => {})
    expect(screen.getByText('Zeroth.')).toBeInTheDocument()
  })

  it('M14: a long line is shown whole: no clamp, no "More", scrolling only past the visible scene', async () => {
    const long = 'I have walked these roads for forty winters, and I tell you plainly: the bridge at Hollowmere was not burned by bandits. '.repeat(4)
    await renderScene(<SpeechBubbles lines={[line(mira.id, 'Mira', long.trim())]} slotOf={slotOf} insets={insets} onReply={vi.fn<(arg?: unknown) => void>()} onDismiss={vi.fn<(arg?: unknown) => void>()} />)
    const text = screen.getByTestId('speech-text')
    expect(text).toHaveTextContent(long.trim())
    expect(text.className).not.toMatch(/line-clamp/)
    expect(screen.queryByText(/More/)).toBeNull()
    expect(screen.queryByRole('button', { name: /show all/ })).toBeNull()
    // The cap is the visible scene (minus the bubble's own header), not a few lines.
    expect(parseFloat(text.style.maxHeight)).toBeGreaterThan(100)
  })

  it('ignores speakers who are not standing in a slot here', async () => {
    await renderScene(<SpeechBubbles lines={[line('char-9-away', 'Away', 'Hm.')]} slotOf={slotOf} insets={insets} onReply={vi.fn<(arg?: unknown) => void>()} onDismiss={vi.fn<(arg?: unknown) => void>()} />)
    expect(screen.queryByTestId('speech-bubble')).toBeNull()
  })
})

describe('hidden hotspots', () => {
  it('mouse: hidden until hovered, a click acts; tap areas are at least 44 px; cropped ones are absent', async () => {
    const onActivate = vi.fn<(arg?: unknown) => void>()
    await renderScene(null, <HotspotLayer hotspots={hotspots} revealed={false} disabled={false} onActivate={onActivate} />)
    const lever = screen.getByRole('button', { name: 'I examine the rusty lever' })
    expect(lever).toHaveAttribute('data-shown', 'false')
    expect(parseFloat(lever.style.width)).toBeGreaterThanOrEqual(44)
    expect(parseFloat(lever.style.height)).toBeGreaterThanOrEqual(44)
    expect(screen.queryByRole('button', { name: 'I examine the cropped thing' })).toBeNull()
    fireEvent.pointerEnter(lever, { pointerType: 'mouse' })
    expect(lever).toHaveAttribute('data-shown', 'true')
    fireEvent.pointerDown(lever, { pointerType: 'mouse' })
    fireEvent.click(lever, { detail: 1 })
    expect(onActivate).toHaveBeenCalledWith(hotspots[0])
  })

  it('touch: first tap reveals ("tap again"), second tap acts; Look shows all and acts on one tap', async () => {
    const onActivate = vi.fn<(arg?: unknown) => void>()
    const { rerender } = await renderScene(null, <HotspotLayer hotspots={hotspots} revealed={false} disabled={false} onActivate={onActivate} />)
    const lever = () => screen.getByRole('button', { name: 'I examine the rusty lever' })
    const tap = () => {
      fireEvent.pointerDown(lever(), { pointerType: 'touch' })
      fireEvent.click(lever(), { detail: 1 })
    }
    tap()
    expect(onActivate).not.toHaveBeenCalled()
    expect(lever()).toHaveAttribute('data-shown', 'true')
    expect(lever()).toHaveTextContent('Tap again: Examine rusty lever')
    tap()
    expect(onActivate).toHaveBeenCalledTimes(1)

    rerender(
      <Scene room={room} characters={[]} orientation="portrait" preset="fantasy" below={<HotspotLayer hotspots={hotspots} revealed disabled={false} onActivate={onActivate} />} />,
    )
    expect(lever()).toHaveAttribute('data-shown', 'true')
    tap()
    expect(onActivate).toHaveBeenCalledTimes(2)
  })

  it('does nothing while a turn is being played', async () => {
    const onActivate = vi.fn<(arg?: unknown) => void>()
    await renderScene(null, <HotspotLayer hotspots={hotspots} revealed disabled onActivate={onActivate} />)
    fireEvent.click(screen.getByRole('button', { name: 'I examine the rusty lever' }), { detail: 0 })
    expect(onActivate).not.toHaveBeenCalled()
  })
})

describe('characters', () => {
  it('sprites are tap targets', async () => {
    const onSelect = vi.fn<(arg?: unknown) => void>()
    await renderScene(null, null, onSelect)
    await userEvent.click(screen.getByRole('button', { name: 'Joss: talk or examine' }))
    expect(onSelect).toHaveBeenCalledWith(joss)
  })

  it('the card shows a light-touch attitude (no numbers) with Talk and Examine', async () => {
    const onTalk = vi.fn<(arg?: unknown) => void>()
    const onExamine = vi.fn<(arg?: unknown) => void>()
    const onClose = vi.fn<(arg?: unknown) => void>()
    await renderScene(<CharacterCard character={joss} slotId="right" insets={insets} busy={false} onTalk={onTalk} onExamine={onExamine} onClose={onClose} />)
    const card = screen.getByRole('dialog', { name: 'Joss' })
    expect(card).toHaveTextContent('Joss keeps the gate.')
    expect(screen.getByTestId('attitude')).toHaveTextContent('Wary')
    expect(screen.getByTestId('attitude')).toHaveTextContent('Needs convincing to help · Charges you extra')
    expect(card.textContent).not.toMatch(/-?40/)
    await userEvent.click(screen.getByRole('button', { name: 'Talk' }))
    await userEvent.click(screen.getByRole('button', { name: 'Examine' }))
    expect(onTalk).toHaveBeenCalled()
    expect(onExamine).toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('M20: a hostile character’s card shows their defence beside their health; a friendly one shows neither', async () => {
    const brute = character('char-2-joss', 'Joss', { hostile: true, role: 'enemy', stats: { hp: 6, maxHp: 9, armor: 2, agility: 1 } as Character['stats'] })
    await renderScene(<CharacterCard character={brute} slotId="right" insets={insets} busy={false} onTalk={() => {}} onExamine={() => {}} onClose={() => {}} />)
    const card = screen.getByRole('dialog', { name: 'Joss' })
    expect(card).toHaveTextContent('6/9 HP')
    expect(within(card).getByRole('img', { name: 'defence 13' })).toHaveTextContent('13')
    cleanup()
    await renderScene(<CharacterCard character={mira} slotId="left" insets={insets} busy={false} onTalk={() => {}} onExamine={() => {}} onClose={() => {}} />)
    expect(screen.queryByTestId('enemy-defence')).toBeNull()
    // The name plate under a hostile sprite (outside a fight) shows it too.
    cleanup()
    render(<Scene room={room} characters={[mira, brute]} orientation="portrait" preset="fantasy" />)
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
    const plate = screen.getByRole('figure', { name: 'Joss' })
    expect(plate).toHaveTextContent('Joss6/913')
    expect(within(screen.getByRole('figure', { name: 'Mira' })).queryByTestId('enemy-defence')).toBeNull()
  })

  it('M13/M21: a trader’s card lists their wares at the trade panel’s price and offers Trade (not for others)', async () => {
    const ware = (id: string, name: string, value: number) => ({ id, name, attributes: { value } })
    const trader = { ...joss, inventory: [ware('item-1-salve', 'Healing Salve', 6), ware('item-2-lantern', 'Hooded Lantern', 8)] } as unknown as Character
    const onTrade = vi.fn<() => void>()
    await renderScene(<CharacterCard character={trader} slotId="right" insets={insets} busy={false} onTalk={() => {}} onExamine={() => {}} onClose={() => {}} onTrade={onTrade} />)
    const wares = screen.getByTestId('wares')
    expect(wares).toHaveTextContent('Wares · buys goods too')
    expect(wares).toHaveTextContent(`Healing Salve${buyPrice(6, -40)} gold`)
    expect(wares).toHaveTextContent(`Hooded Lantern${buyPrice(8, -40)} gold`)
    // M21: buying and selling happen in the trade panel, one tap away.
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['×', 'Trade', 'Talk', 'Examine'])
    await userEvent.click(screen.getByRole('button', { name: 'Trade with Joss' }))
    expect(onTrade).toHaveBeenCalledOnce()
    // Not for someone who does not trade, nor for a hostile merchant.
    cleanup()
    await renderScene(<CharacterCard character={mira} slotId="left" insets={insets} busy={false} onTalk={() => {}} onExamine={() => {}} onClose={() => {}} onTrade={onTrade} />)
    expect(screen.queryByTestId('wares')).toBeNull()
    expect(screen.queryByTestId('trade-button')).toBeNull()
    cleanup()
    await renderScene(<CharacterCard character={{ ...trader, hostile: true }} slotId="right" insets={insets} busy={false} onTalk={() => {}} onExamine={() => {}} onClose={() => {}} onTrade={onTrade} />)
    expect(screen.queryByTestId('trade-button')).toBeNull()
  })
})
