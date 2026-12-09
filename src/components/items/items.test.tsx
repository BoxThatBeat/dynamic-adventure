import { HOTBAR_SIZE, type ClientPlayerAction, type EventOf, type Item } from '@adventure/shared'
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../../test/assetFixtures'
import { firestoreMock } from '../../test/firestoreMock'
import { IDLE, pruneSelection, tapSlot, type HotbarSelection } from '../../lib/hotbarSelection'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))

const { Hotbar } = await import('./Hotbar')
const { ItemPanel } = await import('./ItemPanel')
const { GroundItems } = await import('./GroundItems')
const { ItemIcon } = await import('./ItemIcon')
const { DiceResults } = await import('../game/DiceResults')
const { TurnInput } = await import('../game/TurnInput')
const { resetAssetCache } = await import('../../hooks/useAsset')
const { MediaScope } = await import('../../hooks/mediaScope')
/** M17: pictures are read for the adventure in scope. */
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: ({ children }: { children: ReactNode }) => <MediaScope adventureId="adv-1">{children}</MediaScope> })

function item(id: string, name: string, over: Partial<Item> = {}): Item {
  return {
    id,
    name,
    description: `A ${name.toLowerCase()}.`,
    class: 'tool',
    tags: [],
    attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 0, keyId: null },
    sprite: { prompt: name, assetId: null },
    origin: 'start',
    createdTurn: 0,
    clamped: false,
    ...over,
  }
}

const rope = item('item-1-rope', 'Coil of Rope', { tags: ['rope', 'climbing'], sprite: { prompt: 'rope', assetId: 'icon-rope' } })
const hook = item('item-2-hook', 'Rusty Hook', { tags: ['metal', 'sharp'] })
const tonic = item('item-3-tonic', 'Bitter Tonic', { class: 'consumable', tags: ['drinkable', 'healing'], attributes: { ...rope.attributes, heal: 5, uses: 2 } })
const bar = (...items: (Item | null)[]) => Array.from({ length: HOTBAR_SIZE }, (_, i) => items[i] ?? null)

/** Hotbar + detail panel with real selection state, as GameScreen wires them. */
function Harness({ hotbar, inCombat = false, onAction, onCombine }: { hotbar: (Item | null)[]; inCombat?: boolean; onAction: (a: ClientPlayerAction) => void; onCombine: (a: Item, b: Item) => void }) {
  const [sel, setSel] = useState<HotbarSelection>(IDLE)
  const selection = pruneSelection(sel, hotbar)
  return (
    <>
      <p data-testid="mode">{selection.mode}</p>
      <ItemPanel hotbar={hotbar} selection={selection} onSelectionChange={setSel} onAction={onAction} onCombine={onCombine} inCombat={inCombat} disabled={false} />
      <Hotbar hotbar={hotbar} selection={selection} onSelectionChange={setSel} onAction={onAction} disabled={false} />
    </>
  )
}

function setup(hotbar = bar(rope, hook, tonic), inCombat = false) {
  const onAction = vi.fn<(a: ClientPlayerAction) => void>()
  const onCombine = vi.fn<(a: Item, b: Item) => void>()
  const view = render(<Harness hotbar={hotbar} inCombat={inCombat} onAction={onAction} onCombine={onCombine} />)
  return { onAction, onCombine, ...view }
}

beforeEach(() => {
  resetAssetCache()
  firestoreMock.reset()
})

describe('hotbar selection logic', () => {
  it('select, switch, deselect; combine picks a second item; move swaps with any slot', () => {
    const h = bar(rope, hook, tonic)
    const sel = tapSlot(IDLE, h, 0).selection
    expect(sel).toEqual({ mode: 'use', itemId: rope.id })
    expect(tapSlot(sel, h, 1).selection).toEqual({ mode: 'use', itemId: hook.id })
    expect(tapSlot(sel, h, 0).selection).toEqual(IDLE)
    expect(tapSlot({ mode: 'combine', itemId: rope.id, secondId: null }, h, 2).selection).toEqual({ mode: 'combine', itemId: rope.id, secondId: tonic.id })
    expect(tapSlot({ mode: 'combine', itemId: rope.id, secondId: null }, h, 5).selection).toEqual({ mode: 'combine', itemId: rope.id, secondId: null })
    expect(tapSlot({ mode: 'move', itemId: rope.id }, h, 6)).toEqual({ selection: { mode: 'use', itemId: rope.id }, swap: { from: 0, to: 6 } })
    expect(pruneSelection({ mode: 'combine', itemId: rope.id, secondId: 'item-9-gone' }, h)).toEqual({ mode: 'combine', itemId: rope.id, secondId: null })
    expect(pruneSelection({ mode: 'use', itemId: 'item-9-gone' }, h)).toEqual(IDLE)
  })
})

describe('Hotbar and item panel (M5)', () => {
  it('has 8 slots; tapping selects an item and opens its details; tapping again deselects', async () => {
    setup()
    expect(screen.getAllByTestId('hotbar-slot')).toHaveLength(8)
    expect(screen.getByRole('button', { name: 'Empty slot 4' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    expect(screen.getByRole('button', { name: 'Coil of Rope' })).toHaveAttribute('aria-pressed', 'true')
    const panel = screen.getByTestId('item-panel')
    expect(panel).toHaveTextContent('Coil of Rope')
    expect(panel).toHaveTextContent('tool')
    expect(screen.getByRole('list', { name: 'Tags' })).toHaveTextContent('ropeclimbing')
    expect(panel).toHaveTextContent('A coil of rope.')
    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    expect(screen.queryByTestId('item-panel')).toBeNull()
  })

  it('consumes a healing consumable (combat: as the combat action)', async () => {
    const { onAction, unmount } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Bitter Tonic, 2 left' }))
    expect(screen.getByTestId('item-panel')).toHaveTextContent('Heals 5 · 2 uses left')
    await userEvent.click(screen.getByRole('button', { name: 'Drink' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'consume', itemId: tonic.id })
    unmount()
    const combat = setup(bar(rope, hook, tonic), true)
    await userEvent.click(screen.getByRole('button', { name: 'Bitter Tonic, 2 left' }))
    await userEvent.click(screen.getByRole('button', { name: 'Drink' }))
    expect(combat.onAction).toHaveBeenLastCalledWith({ kind: 'combat_use_item', itemId: tonic.id })
    expect(screen.queryByRole('button', { name: 'Drop…' })).toBeNull()
  })

  it('drops only after confirmation', async () => {
    const { onAction } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Rusty Hook' }))
    await userEvent.click(screen.getByRole('button', { name: 'Drop…' }))
    expect(onAction).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.queryByRole('group', { name: 'Confirm drop' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Drop…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'drop', itemId: hook.id })
  })

  it('moves an item: Move, then tap any slot (touch friendly); drag and drop swaps too', async () => {
    const { onAction } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByTestId('item-panel')).toHaveTextContent('Tap a slot to move Coil of Rope there.')
    await userEvent.click(screen.getByRole('button', { name: 'Move to empty slot 6' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'swap_slots', from: 0, to: 5 })
    expect(screen.getByTestId('mode')).toHaveTextContent('use')

    const [first, , third] = screen.getAllByTestId('hotbar-slot')
    const data = { effectAllowed: '', setData: () => {} }
    fireEvent.dragStart(first!, { dataTransfer: data })
    fireEvent.dragOver(third!, { dataTransfer: data })
    fireEvent.drop(third!, { dataTransfer: data })
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'swap_slots', from: 0, to: 2 })
  })

  it('combines two selected items: select, Combine…, tap the second, confirm', async () => {
    const { onCombine } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Coil of Rope' }))
    await userEvent.click(screen.getByRole('button', { name: 'Combine…' }))
    expect(screen.getByTestId('item-panel')).toHaveTextContent('Combine Coil of Rope with… tap another item.')
    expect(screen.getByRole('button', { name: 'Combine' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Rusty Hook' }))
    expect(screen.getByRole('button', { name: 'Rusty Hook' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Coil of Rope' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('item-panel')).toHaveTextContent('Combine Coil of Rope and Rusty Hook? Both are used up.')
    await userEvent.click(screen.getByRole('button', { name: 'Combine' }))
    expect(onCombine).toHaveBeenCalledWith(rope, hook)
    // Cancel goes back to the first item.
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('mode')).toHaveTextContent('use')
  })

  it('keys 1-8 select slots when not typing', () => {
    setup()
    fireEvent.keyDown(document.body, { key: '2' })
    expect(screen.getByRole('button', { name: 'Rusty Hook' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.getByTestId('mode')).toHaveTextContent('idle')
  })
})

describe('item icons (M5)', () => {
  it('show a glyph while drawing and the transparent sprite once ready', () => {
    render(<ItemIcon item={rope} />)
    expect(document.querySelector('[data-icon-status]')).toHaveAttribute('data-icon-status', 'loading')
    expect(document.querySelector('img')).toBeNull()
    act(() => firestoreMock.emit('assets/icon-rope', assetDoc('icon-rope', { status: 'pending' }, 'item_icon')))
    // M10: a still tile behind the glyph, never a shimmer.
    expect(document.querySelector('[data-drawing]')).not.toBeNull()
    expect(document.querySelector('.shimmer')).toBeNull()
    act(() => firestoreMock.emit('assets/icon-rope', assetDoc('icon-rope', {}, 'item_icon')))
    expect(document.querySelector('img')).toHaveAttribute('src', 'https://img.test/icon-rope.webp')
  })

  it('fall back to the glyph alone when the picture failed', () => {
    render(<ItemIcon item={rope} />)
    act(() => firestoreMock.emit('assets/icon-rope', assetDoc('icon-rope', { status: 'failed' }, 'item_icon')))
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('[data-drawing]')).toBeNull()
    expect(document.querySelector('svg')).not.toBeNull()
  })
})

describe('ground items (M5)', () => {
  it('pick up on tap; disabled with a note when the hotbar is full', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    const { rerender } = render(<GroundItems items={[hook]} hotbarFull={false} disabled={false} onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: 'Pick up Rusty Hook' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'pick_up', itemId: hook.id })
    rerender(<GroundItems items={[hook]} hotbarFull disabled={false} onAction={onAction} />)
    expect(screen.getByRole('button', { name: 'Pick up Rusty Hook' })).toBeDisabled()
    expect(screen.getByTestId('ground-items')).toHaveTextContent('Hotbar full')
  })
})

describe('select-to-use input and dice results (M5)', () => {
  it('shows the selected item above the input and clears it', async () => {
    const onClear = vi.fn<() => void>()
    render(<TurnInput value="" onChange={() => {}} onSubmit={() => {}} disabled={false} pending={false} item={{ name: 'Coil of Rope' }} onClearItem={onClear} />)
    expect(screen.getByTestId('using-item')).toHaveTextContent('Using Coil of Rope')
    expect(screen.getByPlaceholderText('What do you do with it?')).toBeInTheDocument()
    expect(screen.getByLabelText('What you do with the Coil of Rope')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Stop using Coil of Rope' }))
    expect(onClear).toHaveBeenCalled()
  })

  it('shows a skill check with the die, modifiers, total vs DC and the outcome, and leaves a broken item to the notices', () => {
    const check: EventOf<'skill_check'> = {
      type: 'skill_check',
      summary: '',
      intent: 'pry the lever loose',
      stat: 'might',
      difficulty: 'hard',
      dc: 15,
      itemId: hook.id,
      modifiers: [
        { source: 'might', value: 1 },
        { source: 'Rusty Hook: metal', value: 2 },
      ],
      roll: { purpose: 'skill', actorId: 'player', label: '', notation: '1d20+3', dice: [9], sides: 20, modifier: 3, total: 12, target: 15, success: false, critical: null },
      success: false,
      margin: -3,
    }
    render(<DiceResults events={[check, { type: 'item_removed', summary: '', itemId: hook.id, itemName: 'Rusty Hook', cause: 'broken', toCharacterId: null, payment: 0 }]} />)
    const r = screen.getByTestId('dice-result')
    expect(r).toHaveTextContent('pry the lever loose')
    expect(r).toHaveTextContent('9 +3 = 12 vs 15')
    expect(r).toHaveTextContent('Failure')
    expect(r).toHaveTextContent('might +1 · Rusty Hook: metal +2 · hard')
    // M12: a broken item is a notice under the entry (src/lib/notices.ts), not a dice row.
    expect(screen.queryByTestId('item-lost')).toBeNull()
  })
})
