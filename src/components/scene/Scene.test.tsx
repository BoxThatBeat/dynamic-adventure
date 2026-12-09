import { DEFAULT_SLOTS, SPRITE_HEIGHT, type Character, type Room } from '@adventure/shared'
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../../test/assetFixtures'
import { firestoreMock } from '../../test/firestoreMock'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))
type RetryRes = { result: 'queued' | 'busy' | 'daily_limit' | 'exhausted'; assetId: string | null }
const retryAsset = vi.fn<(req: { adventureId: string; assetId: string }) => Promise<RetryRes>>(async () => ({ result: 'queued', assetId: 'x' }))
vi.mock('../../api', () => ({ retryAsset: (req: { adventureId: string; assetId: string }) => retryAsset(req) }))

const { Scene } = await import('./Scene')
const { useSceneGeometry } = await import('./sceneGeometry')
const { resetAssetCache } = await import('../../hooks/useAsset')
const { MediaScope } = await import('../../hooks/mediaScope')
/** M17: pictures are read for the adventure in scope. */
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: ({ children }: { children: ReactNode }) => <MediaScope adventureId="adv-1">{children}</MediaScope> })

const W = 390
const H = 844
const rect = HTMLElement.prototype.getBoundingClientRect
beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: W, height: H, x: 0, y: 0, top: 0, left: 0, right: W, bottom: H, toJSON: () => ({}) })
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = rect
})
beforeEach(() => {
  resetAssetCache()
  firestoreMock.reset()
  retryAsset.mockClear()
})

function room(over: Partial<Room['background']['variants']> = {}, occupant: string | null = 'char-1-wick'): Room {
  return {
    id: 'room-1-gate',
    name: 'Hollowmere Gate',
    description: '',
    exits: [],
    hotspots: [{ id: 'door', label: 'Door', kind: 'feature', targetId: null, portrait: { x: 0.4, y: 0.3, w: 0.2, h: 0.2 }, landscape: { x: 0.4, y: 0.3, w: 0.2, h: 0.2 } }],
    slots: DEFAULT_SLOTS.map((s, i) => ({ id: s.id, characterId: i === 0 ? occupant : null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
    groundItems: [],
    background: { prompt: 'gate', scars: [], variants: { portrait: { assetId: 'bg-portrait', scars: [] }, landscape: null, ...over } },
    createdTurn: 0,
    createdAct: 1,
    visits: 1,
    usedHotspotIds: [],
  }
}

const wick = {
  id: 'char-1-wick',
  name: 'Old Wick',
  hostile: false,
  stats: { hp: 6, maxHp: 6 },
  sprite: { prompt: 'lamplighter', assetId: 'sprite-wick', variants: [], activeVariant: null },
} as unknown as Character

function Anchor() {
  const g = useSceneGeometry()
  const box = g?.slotBox('left')
  const hot = g?.hotspotBox(g ? { id: 'door', label: 'Door', kind: 'feature', targetId: null, portrait: { x: 0.4, y: 0.3, w: 0.2, h: 0.2 }, landscape: { x: 0, y: 0, w: 0, h: 0 } } : (null as never))
  return <p data-testid="anchor">{box ? `${Math.round(box.head.x)},${Math.round(box.head.y)} ${Math.round(hot!.left)}` : 'none'}</p>
}

describe('Scene', () => {
  it('no shimmer while a picture is still painted (M10: a calm note only), then the image with object-fit cover', () => {
    const { container } = render(<Scene room={room()} characters={[wick]} orientation="portrait" preset="fantasy" />)
    expect(screen.getByText('Painting the scene…')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait', { status: 'generating' }))
      firestoreMock.emit('assets/sprite-wick', assetDoc('sprite-wick', { status: 'pending' }, 'sprite'))
    })
    expect(container.querySelector('.shimmer')).toBeNull()
    expect(container.querySelector('[data-testid=sprite-silhouette]')).toBeNull() // nothing half-drawn
    // the sprite slot is already laid out (name plate) so nothing moves when images arrive
    const figure = container.querySelector('[data-slot-id="left"]') as HTMLElement
    const before = { left: figure.style.left, top: figure.style.top, height: figure.style.height }
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/sprite-wick', assetDoc('sprite-wick', {}, 'sprite'))
    })
    const bg = container.querySelector('img[src="https://img.test/bg-portrait.webp"]')!
    expect(bg).toHaveClass('object-cover')
    expect(screen.queryByText('Painting the scene…')).not.toBeInTheDocument()
    const sprite = container.querySelector('img[src="https://img.test/sprite-wick.webp"]')!
    expect(sprite).toHaveClass('object-contain')
    expect(figure.style.top).toBe(before.top)
    expect(figure.style.height).toBe(before.height)
    expect(screen.getByLabelText('Old Wick')).toBeInTheDocument()
  })

  it('places sprites through the cover crop: feet on the slot, height from SPRITE_HEIGHT', () => {
    const { container } = render(<Scene room={room()} characters={[wick]} orientation="portrait" preset="fantasy" />)
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
    const f = container.querySelector('[data-slot-id="left"]') as HTMLElement
    const imgWidth = H * (768 / 1376)
    const left = (W - imgWidth) / 2
    const height = SPRITE_HEIGHT.portrait * H
    expect(parseFloat(f.style.height)).toBeCloseTo(height)
    // M20: feet on the ground line near the bottom of the picture.
    expect(DEFAULT_SLOTS[0].portrait.y).toBe(0.86)
    expect(parseFloat(f.style.top) + parseFloat(f.style.height)).toBeCloseTo(0.86 * H)
    expect(parseFloat(f.style.left) + parseFloat(f.style.width) / 2).toBeCloseTo(left + 0.28 * imgWidth)
  })

  it('exposes geometry to overlays (speech-bubble anchors, hotspots)', () => {
    render(
      <Scene room={room()} characters={[wick]} orientation="portrait" preset="fantasy">
        <Anchor />
      </Scene>,
    )
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
    const imgWidth = H * (768 / 1376)
    const left = (W - imgWidth) / 2
    expect(screen.getByTestId('anchor')).toHaveTextContent(`${Math.round(left + 0.28 * imgWidth)},${Math.round((0.86 - SPRITE_HEIGHT.portrait) * H)} ${Math.round(left + 0.4 * imgWidth)}`)
  })

  it('a rotated device shows the other orientation while this one is drawn', () => {
    const r = room({ landscape: { assetId: 'bg-land', scars: [] } })
    const { container } = render(<Scene room={r} characters={[]} orientation="landscape" preset="noir" />)
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/bg-land', assetDoc('bg-land', { status: 'pending', orientation: 'landscape' }))
    })
    expect(container.querySelector('img[src="https://img.test/bg-portrait.webp"]')).not.toBeNull()
    expect(screen.getByText('Redrawing for this screen…')).toBeInTheDocument()
    expect(screen.getByTestId('scene')).toHaveAttribute('data-orientation', 'portrait')
  })

  it('keeps showing the previous link while a scar edit is drawn', () => {
    const r = room({ portrait: { assetId: 'bg-portrait', scars: [{ scarId: 'scar-1', assetId: 'scar-a' }] } })
    const { container } = render(<Scene room={r} characters={[]} orientation="portrait" preset="noir" />)
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/scar-a', assetDoc('scar-a', { status: 'waiting', kind: 'room_scar' }))
    })
    expect(container.querySelector('img[src="https://img.test/bg-portrait.webp"]')).not.toBeNull()
    expect(screen.getByText('Updating the scene…')).toBeInTheDocument()
  })

  it('failed: says so and retries the newest link; over the daily limit: explains why', async () => {
    const { rerender } = render(<Scene room={room()} characters={[]} orientation="portrait" preset="horror" />)
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait', { status: 'failed', error: 'boom' })))
    expect(screen.getByText('Some pictures could not be drawn.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retryAsset).toHaveBeenCalledWith({ adventureId: 'adv-1', assetId: 'bg-portrait' })

    rerender(<Scene room={room({ portrait: { assetId: 'bg-deferred', scars: [] } })} characters={[]} orientation="portrait" preset="horror" />)
    act(() => firestoreMock.emit('assets/bg-deferred', assetDoc('bg-deferred', { status: 'deferred' })))
    expect(screen.getByText(/Daily picture limit reached/)).toBeInTheDocument()
    retryAsset.mockResolvedValueOnce({ result: 'daily_limit', assetId: null })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/after midnight UTC/)).toBeInTheDocument()
  })

  it('cross-fades a new scar link in over the old picture once it has loaded (M6)', () => {
    const r1 = room({ portrait: { assetId: 'bg-portrait', scars: [] } })
    const { container, rerender } = render(<Scene room={r1} characters={[]} orientation="portrait" preset="noir" />)
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/scar-a', assetDoc('scar-a', { status: 'generating', kind: 'room_scar' }))
    })
    const layers = () => [...screen.getByTestId('scene-background').querySelectorAll('img')].map((i) => [i.getAttribute('src')!.replace('https://img.test/', ''), i.dataset.layer])
    fireEvent.load(container.querySelector('img[src="https://img.test/bg-portrait.webp"]')!)
    expect(layers()).toEqual([['bg-portrait.webp', 'shown']])

    rerender(<Scene room={room({ portrait: { assetId: 'bg-portrait', scars: [{ scarId: 'scar-1', assetId: 'scar-a' }] } })} characters={[]} orientation="portrait" preset="noir" />)
    expect(layers()).toEqual([['bg-portrait.webp', 'shown']]) // the scar is still being drawn
    act(() => firestoreMock.emit('assets/scar-a', assetDoc('scar-a', { kind: 'room_scar' })))
    expect(layers()).toEqual([
      ['bg-portrait.webp', 'shown'],
      ['scar-a.webp', 'loading'],
    ])
    fireEvent.load(container.querySelector('img[src="https://img.test/scar-a.webp"]')!)
    expect(layers()).toEqual([
      ['bg-portrait.webp', 'shown'],
      ['scar-a.webp', 'fading-in'],
    ])
    fireEvent.transitionEnd(container.querySelector('img[src="https://img.test/scar-a.webp"]')!)
    expect(layers()).toEqual([['scar-a.webp', 'shown']])
  })

  it('shows the previous sprite while a new appearance variant is drawn (M6)', () => {
    const wounded = {
      ...wick,
      sprite: { ...wick.sprite, variants: [{ key: 'wounded', description: 'hurt', editPrompt: 'hurt', parentKey: null, assetId: 'sprite-wounded', createdTurn: 2, drawn: true }], activeVariant: 'wounded' },
    } as Character
    const { container } = render(<Scene room={room()} characters={[wounded]} orientation="portrait" preset="fantasy" />)
    act(() => {
      firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait'))
      firestoreMock.emit('assets/sprite-wick', assetDoc('sprite-wick', {}, 'sprite'))
      firestoreMock.emit('assets/sprite-wounded', assetDoc('sprite-wounded', { status: 'generating' }, 'sprite'))
    })
    const sprite = () => [...container.querySelectorAll('[data-slot-id="left"] img')].map((i) => i.getAttribute('src'))
    expect(sprite()).toEqual(['https://img.test/sprite-wick.webp'])
    act(() => firestoreMock.emit('assets/sprite-wounded', assetDoc('sprite-wounded', {}, 'sprite')))
    expect(sprite()).toContain('https://img.test/sprite-wounded.webp')
  })

  it('draws the defeated where they fell, slumped and not tappable (M6)', () => {
    const fallen = { ...wick, id: 'char-2-ghoul', name: 'Ghoul', hostile: true, status: 'defeated', roomId: 'room-1-gate', slotId: 'right' } as unknown as Character
    const onSelect = vi.fn<(c: Character) => void>()
    const { container } = render(<Scene room={room()} characters={[wick]} fallen={[fallen]} orientation="portrait" preset="fantasy" onCharacterSelect={onSelect} />)
    act(() => firestoreMock.emit('assets/bg-portrait', assetDoc('bg-portrait')))
    const fig = container.querySelector('[data-character-id="char-2-ghoul"]')!
    expect(fig).toHaveAttribute('data-state', 'defeated')
    expect(fig.querySelector('.sprite-fallen')).not.toBeNull()
    expect(fig.querySelector('button')).toBeNull()
    expect(fig).toHaveTextContent('Ghoul· defeated')
    expect(screen.getByRole('button', { name: 'Old Wick: talk or examine' })).toBeInTheDocument()
  })
})
