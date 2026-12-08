import type { GetStorybookResponse, StorybookView } from '@adventure/shared'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Before anything that imports firebase/firestore (the mock factory below reads it).
import { firestoreMock } from '../../test/firestoreMock'
import { resetAssetCache, type AssetView } from '../../hooks/useAsset'
import { resetStorybooks } from '../../hooks/useStorybook'
import { resetDecodes, setImageDecoder } from '../../lib/preload'
import { STORYBOOK_REVEAL_TIMEOUT_MS, bookReady, choosePicture, pictureCandidates, roman } from '../../lib/storybook'
import { StorybookScreen } from '../../screens/StorybookScreen'
import { assetDoc } from '../../test/assetFixtures'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))
vi.mock('../../lib/orientation', () => ({ useOrientation: () => 'portrait' }))
const getStorybook = vi.hoisted(() => vi.fn<(req: { adventureId: string }) => Promise<GetStorybookResponse>>())
vi.mock('../../api', () => ({ getStorybook }))

const ready = (id: string, orientation: 'portrait' | 'landscape' = 'portrait'): AssetView => ({ status: 'ready', doc: assetDoc(id, { orientation }) })
const views = (entries: Record<string, AssetView>) => new Map(Object.entries(entries))

describe('storybook pictures (M15)', () => {
  const pictures = { portrait: ['scar-2-p', 'scar-1-p', 'base-p'], landscape: ['base-l'] }
  const candidates = pictureCandidates(pictures, 'portrait')

  it('prefers the final scarred picture in the reader\'s orientation', () => {
    expect(candidates.map((c) => c.id)).toEqual(['scar-2-p', 'scar-1-p', 'base-p', 'base-l'])
    expect(choosePicture(candidates, views({ 'scar-2-p': ready('scar-2-p'), 'scar-1-p': ready('scar-1-p'), 'base-p': ready('base-p'), 'base-l': ready('base-l', 'landscape') }))).toMatchObject({
      status: 'ready',
      assetId: 'scar-2-p',
      orientation: 'portrait',
      width: 768,
      height: 1376,
    })
  })

  it('a newest edit that failed or is still being drawn falls back to the room as it looked before; never waits for drawing', () => {
    const failed: AssetView = { status: 'failed', doc: assetDoc('scar-2-p', { status: 'failed' }) }
    const drawing: AssetView = { status: 'generating', doc: assetDoc('scar-1-p', { status: 'generating' }) }
    expect(choosePicture(candidates, views({ 'scar-2-p': failed, 'scar-1-p': drawing, 'base-p': ready('base-p') }))).toMatchObject({ assetId: 'base-p' })
  })

  it('waits only while a preferred doc is still being read', () => {
    expect(choosePicture(candidates, views({ 'scar-2-p': { status: 'loading', doc: null }, 'base-p': ready('base-p') }))).toEqual({ status: 'resolving' })
  })

  it('uses the other orientation when this one was never drawn or has nothing ready; none at all leaves the passage alone', () => {
    const portraitNone = pictureCandidates({ portrait: [], landscape: ['base-l'] }, 'portrait')
    expect(choosePicture(portraitNone, views({ 'base-l': ready('base-l', 'landscape') }))).toMatchObject({ assetId: 'base-l', orientation: 'landscape', width: 1376, height: 768 })
    const missing: AssetView = { status: 'missing', doc: null }
    expect(choosePicture(candidates, views({ 'scar-2-p': missing, 'scar-1-p': missing, 'base-p': missing, 'base-l': { status: 'deferred', doc: assetDoc('base-l', { status: 'deferred' }) } }))).toEqual({ status: 'none' })
    expect(choosePicture([], views({}))).toEqual({ status: 'none' })
  })

  it('the book opens when every picture is chosen and the first two are decoded (or broken)', () => {
    const a = { status: 'ready' as const, assetId: 'a', url: 'u/a', width: 1, height: 2, orientation: 'portrait' as const }
    const b = { ...a, assetId: 'b', url: 'u/b' }
    const c = { ...a, assetId: 'c', url: 'u/c' }
    const decoded = (urls: string[], errors: string[] = []) => (url: string) => (urls.includes(url) ? 'decoded' : errors.includes(url) ? 'error' : 'pending') as never
    expect(bookReady([a, { status: 'none' }, b, c], decoded(['u/a', 'u/b']))).toBe(true)
    expect(bookReady([a, b, c], decoded(['u/a']))).toBe(false)
    expect(bookReady([a, b, c], decoded(['u/a'], ['u/b']))).toBe(true)
    expect(bookReady([a, { status: 'resolving' }], decoded(['u/a']))).toBe(false)
    expect(bookReady([{ status: 'none' }], decoded([]))).toBe(true)
  })

  it('numbers chapters in roman numerals', () => {
    expect([1, 4, 9, 14, 40, 49].map(roman)).toEqual(['I', 'IV', 'IX', 'XIV', 'XL', 'XLIX'])
  })
})

const BOOK: StorybookView = {
  title: 'The Lantern of Hollowmere',
  playerName: 'Mara',
  preset: 'fantasy',
  outcome: 'bittersweet',
  source: 'model',
  createdAtMs: 1,
  passages: [
    { roomId: 'room-1', roomName: 'Village Square', text: 'Mara began in the square.\n\nThe fountain was dry.', pictures: { portrait: ['sq-scar', 'sq-base'], landscape: [] } },
    { roomId: 'room-2', roomName: 'Bell Lane', text: 'Then Mara came to the lane.', pictures: { portrait: [], landscape: ['lane-l'] } },
    { roomId: 'room-3', roomName: 'Old Cellar', text: 'The cellar kept its secrets.', pictures: { portrait: [], landscape: [] } },
    { roomId: 'room-4', roomName: 'Bell Tower', text: 'At the top, the bell rang once.', pictures: { portrait: ['tower-p'], landscape: [] } },
  ],
}

function emitAll() {
  act(() => {
    firestoreMock.emit('assets/sq-scar', assetDoc('sq-scar'))
    firestoreMock.emit('assets/sq-base', assetDoc('sq-base'))
    firestoreMock.emit('assets/lane-l', assetDoc('lane-l', { orientation: 'landscape' }))
    firestoreMock.emit('assets/tower-p', assetDoc('tower-p'))
  })
}

describe('StorybookScreen (M15)', () => {
  beforeEach(() => {
    resetStorybooks()
    resetAssetCache()
    resetDecodes()
    firestoreMock.reset()
    getStorybook.mockReset()
    window.location.hash = '#/story/adv-1'
  })
  afterEach(() => {
    setImageDecoder(() => Promise.resolve())
    vi.useRealTimers()
  })

  it('one calm loading state until the text and the first pictures are ready, then the whole book', async () => {
    let answer!: (r: GetStorybookResponse) => void
    getStorybook.mockReturnValue(new Promise((r) => (answer = r)))
    render(<StorybookScreen adventureId="adv-1" from="saves" />)
    expect(screen.getByTestId('storybook-loading')).toHaveTextContent('Binding your storybook…')
    await act(async () => answer({ storybook: BOOK, cached: false }))
    // The text is here, but the pictures' docs are not read yet: still the same loading state.
    expect(screen.getByTestId('storybook-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('storybook')).toBeNull()
    emitAll()
    await act(async () => {})
    expect(getStorybook).toHaveBeenCalledExactlyOnceWith({ adventureId: 'adv-1' })

    const book = await screen.findByTestId('storybook')
    expect(screen.queryByTestId('storybook-loading')).toBeNull()
    // Title page: title (focused, the page's only h1), hero, how it ended.
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1).toHaveTextContent('The Lantern of Hollowmere')
    expect(h1).toHaveFocus()
    expect(screen.getByTestId('storybook-hero')).toHaveTextContent('The tale of Mara')
    expect(screen.getByTestId('storybook-outcome')).toHaveTextContent('A bittersweet end')
    // One chapter per place, in order, each with a heading.
    const chapters = within(book).getAllByTestId('storybook-passage')
    expect(chapters.map((c) => c.dataset.roomId)).toEqual(['room-1', 'room-2', 'room-3', 'room-4'])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Chapter IVillage Square', 'Chapter IIBell Lane', 'Chapter IIIOld Cellar', 'Chapter IVBell Tower'])
    // Pictures: the newest scarred one; the other orientation whole when this one was never drawn;
    // none for a place without any picture (its passage stays); alt text is the place's name.
    const pic = (i: number) => within(chapters[i]!).queryByTestId('storybook-picture')
    expect(pic(0)).toHaveAttribute('src', 'https://img.test/sq-scar.webp')
    expect(pic(0)).toHaveAttribute('alt', 'Village Square')
    expect(pic(1)).toHaveAttribute('data-orientation', 'landscape')
    expect(pic(2)).toBeNull()
    expect(chapters[2]).toHaveTextContent('The cellar kept its secrets.')
    expect(pic(3)).toHaveAttribute('alt', 'Bell Tower')
    // Each frame has its size before its picture loads (no jump): the picture's own shape.
    const frames = within(book).getAllByTestId('storybook-frame')
    expect(frames[0]!.style.aspectRatio).toBe('768 / 1376')
    expect(frames[1]!.style.aspectRatio).toBe('1376 / 768')
    // The first two pictures load at once; later ones as the reader scrolls.
    expect(pic(0)).toHaveAttribute('loading', 'eager')
    expect(pic(1)).toHaveAttribute('loading', 'eager')
    expect(pic(3)).toHaveAttribute('loading', 'lazy')
    // Paragraphs are kept.
    expect(within(chapters[0]!).getAllByText(/./, { selector: 'p' })).toHaveLength(2)
    expect(book).toHaveTextContent('The End')
  })

  it('closes back to where it was opened (also with Escape); a second visit uses the stored book', async () => {
    getStorybook.mockResolvedValue({ storybook: BOOK, cached: true })
    const { unmount } = render(<StorybookScreen adventureId="adv-1" from="ending" />)
    await act(async () => {})
    emitAll()
    await screen.findByTestId('storybook')
    await userEvent.click(screen.getAllByRole('button', { name: 'Back to the ending' })[0]!)
    expect(window.location.hash).toBe('#/play/adv-1')
    window.location.hash = '#/story/adv-1/from-ending'
    await userEvent.keyboard('{Escape}')
    expect(window.location.hash).toBe('#/play/adv-1')
    expect(screen.getByRole('link', { name: 'Back to your adventures' })).toHaveAttribute('href', '#/')
    unmount()
    render(<StorybookScreen adventureId="adv-1" from="saves" />)
    expect(await screen.findByTestId('storybook')).toBeInTheDocument()
    expect(getStorybook).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getAllByRole('button', { name: 'Back to your adventures' })[0]!)
    expect(window.location.hash).toBe('#/')
  })

  it('a picture that never decodes holds the book only up to the timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    setImageDecoder(() => new Promise(() => {}))
    getStorybook.mockResolvedValue({ storybook: BOOK, cached: true })
    render(<StorybookScreen adventureId="adv-1" from="saves" />)
    await act(async () => {})
    emitAll()
    await act(async () => {})
    expect(screen.getByTestId('storybook-loading')).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTime(STORYBOOK_REVEAL_TIMEOUT_MS + 10))
    expect(screen.getByTestId('storybook')).toBeInTheDocument()
  })

  it('a daily limit or an unavailable storyteller is friendly and can be retried', async () => {
    getStorybook
      .mockRejectedValueOnce({ code: 'functions/resource-exhausted', message: 'You have had all 5 new storybooks written for today.', details: { reason: 'daily_quota', resetsAtMs: Date.UTC(2026, 11, 9) } })
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'The storyteller is unavailable right now. Nothing was lost — try again in a moment.', details: { reason: 'storyteller_unavailable' } })
      .mockResolvedValueOnce({ storybook: BOOK, cached: false })
    render(<StorybookScreen adventureId="adv-1" from="saves" />)
    const error = await screen.findByTestId('storybook-error')
    expect(error).toHaveTextContent('No more new storybooks today')
    expect(screen.getByRole('alert')).toHaveTextContent('You have had all 5 new storybooks written for today.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The storyteller is unavailable right now')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await act(async () => {})
    emitAll()
    expect(await screen.findByTestId('storybook')).toBeInTheDocument()
    expect(getStorybook).toHaveBeenCalledTimes(3)
  })

  it('an unfinished adventure has no storybook yet (no retry offered)', async () => {
    getStorybook.mockRejectedValue({ code: 'functions/failed-precondition', message: 'The storybook is written once the adventure has ended.', details: { reason: 'adventure_not_ended' } })
    render(<StorybookScreen adventureId="adv-1" from="saves" />)
    expect(await screen.findByTestId('storybook-error')).toHaveTextContent('This story is not over yet')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Back to your adventures' })).toBeInTheDocument()
  })
})
