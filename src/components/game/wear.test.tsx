import { HANDS_FULL, HOTBAR_SIZE, type ClientPlayerAction, type Equipment, type Item, type Player, type Wear } from '@adventure/shared'
import { render as rtlRender, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { firestoreMock } from '../../test/firestoreMock'
import { playerView } from '../../lib/playerView'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))

const { PlayerSheet } = await import('./PlayerSheet')
const { ItemPanel } = await import('../items/ItemPanel')
const { resetAssetCache } = await import('../../hooks/useAsset')
const { MediaScope } = await import('../../hooks/mediaScope')
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: ({ children }: { children: ReactNode }) => <MediaScope adventureId="adv-1">{children}</MediaScope> })

/**
 * M22: the Equip button on a selected wearable, and the You page's faded figure with the six body
 * slots, what is worn in each, its stats and Remove; the numbers show what worn things add.
 */

function item(id: string, name: string, over: Partial<Item> = {}): Item {
  return {
    id,
    name,
    description: `A ${name.toLowerCase()}.`,
    class: 'tool',
    tags: [],
    attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 4, keyId: null },
    sprite: { prompt: name, assetId: null },
    origin: 'start',
    createdTurn: 0,
    clamped: false,
    ...over,
  }
}

const wear = (w: Partial<Wear> & Pick<Wear, 'slot'>): Wear => ({ armor: 0, might: 0, agility: 0, wits: 0, maxHp: 0, ...w })
const cap = item('item-5-cap', 'Leather Cap', { class: 'armor', wear: wear({ slot: 'head', armor: 1 }) })
const hat = item('item-6-hat', 'Felt Hat', { class: 'clothing', wear: wear({ slot: 'head', wits: 1 }) })
const ring = item('item-7-ring', 'Copper Ring', { class: 'accessory', wear: wear({ slot: 'fingers', maxHp: 2 }) })
const rope = item('item-1-rope', 'Coil of Rope')
const bar = (...items: (Item | null)[]) => Array.from({ length: HOTBAR_SIZE }, (_, i) => items[i] ?? null)
const none: Equipment = { head: null, chest: null, hands: null, fingers: null, legs: null, feet: null }

function player(hotbar: (Item | null)[], equipment?: Partial<Equipment>): Player {
  return {
    name: 'Ada',
    stats: { maxHp: 20, hp: 20, might: 1, agility: 1, wits: 1, armor: 0, damage: { count: 1, sides: 3, bonus: 0 } },
    hotbar,
    gold: 10,
    deaths: 0,
    growth: [],
    ...(equipment ? { equipment: { ...none, ...equipment } } : {}),
  }
}

beforeEach(() => {
  resetAssetCache()
  firestoreMock.reset()
})

describe('Equip on a selected wearable (M22)', () => {
  it('shows the slot and bonuses and sends equip; says what it replaces', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    const { rerender } = render(
      <ItemPanel hotbar={bar(rope, hat)} selection={{ mode: 'use', itemId: hat.id }} onSelectionChange={() => {}} onAction={onAction} onCombine={() => {}} inCombat={false} disabled={false} />,
    )
    expect(screen.getByTestId('item-stats')).toHaveTextContent('clothing · Worn: head · Wits +1 · Worth 4 gold')
    expect(screen.getByTestId('item-wear-note')).toHaveTextContent('Equip it to wear it on your head.')
    await userEvent.click(screen.getByRole('button', { name: 'Equip Felt Hat (head)' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'equip', itemId: hat.id })
    rerender(
      <ItemPanel hotbar={bar(rope, hat)} selection={{ mode: 'use', itemId: hat.id }} onSelectionChange={() => {}} onAction={onAction} onCombine={() => {}} inCombat={false} disabled equipment={{ ...none, head: cap }} />,
    )
    expect(screen.getByTestId('item-wear-note')).toHaveTextContent('instead of the Leather Cap, which goes back to your hotbar')
    expect(screen.getByRole('button', { name: 'Equip Felt Hat (head)' })).toBeDisabled()
  })

  it('offers no Equip for something that is not worn', () => {
    render(<ItemPanel hotbar={bar(rope)} selection={{ mode: 'use', itemId: rope.id }} onSelectionChange={() => {}} onAction={() => {}} onCombine={() => {}} inCombat={false} disabled={false} />)
    expect(screen.queryByTestId('equip-button')).toBeNull()
    expect(screen.getByTestId('item-stats')).toHaveTextContent('tool · Worth 4 gold')
  })

  it('reads armour as "armour"', () => {
    render(<ItemPanel hotbar={bar(cap)} selection={{ mode: 'use', itemId: cap.id }} onSelectionChange={() => {}} onAction={() => {}} onCombine={() => {}} inCombat={false} disabled={false} />)
    expect(screen.getByTestId('item-stats')).toHaveTextContent('armour · Worn: head · Armour +1')
  })
})

describe('the You page: what you wear (M22)', () => {
  it('shows six labelled slots on the figure, the worn ones with their item, and opens on the first worn slot', () => {
    render(<PlayerSheet adventure={{ player: player(bar(rope), { head: cap, fingers: ring }) }} onClose={() => {}} onAction={() => {}} />)
    const figure = screen.getByTestId('worn-figure')
    const slots = within(figure).getAllByRole('button')
    expect(slots.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Head: Leather Cap',
      'Chest: nothing worn',
      'Hands: nothing worn',
      'Fingers: Copper Ring',
      'Legs: nothing worn',
      'Feet: nothing worn',
    ])
    expect(within(figure).getByRole('button', { name: 'Head: Leather Cap' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('worn-detail')).toHaveTextContent('Leather Cap')
    expect(screen.getByTestId('worn-detail')).toHaveTextContent('Armour +1')
  })

  it('selecting a slot shows its item and Remove sends unequip; an empty slot says what goes there', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    render(<PlayerSheet adventure={{ player: player(bar(rope), { head: cap, fingers: ring }) }} onClose={() => {}} onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: 'Fingers: Copper Ring' }))
    expect(screen.getByTestId('worn-detail')).toHaveTextContent('Max health +2')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Copper Ring (back to your hotbar)' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'unequip', slot: 'fingers' })
    await userEvent.click(screen.getByRole('button', { name: 'Feet: nothing worn' }))
    expect(screen.getByTestId('worn-detail')).toHaveTextContent('Nothing on your feet. Select boots or shoes in your hotbar and tap Equip.')
    expect(screen.queryByTestId('remove-button')).toBeNull()
  })

  it('works with the keyboard: Tab to a slot, Enter selects it', async () => {
    render(<PlayerSheet adventure={{ player: player(bar(rope), { head: cap }) }} onClose={() => {}} onAction={() => {}} />)
    const legs = screen.getByRole('button', { name: 'Legs: nothing worn' })
    legs.focus()
    await userEvent.keyboard('{Enter}')
    expect(legs).toHaveAttribute('aria-pressed', 'true')
  })

  it('Remove is refused with the reason when the hotbar is full, waits while busy, and shows a refusal from the server', () => {
    const full = Array.from({ length: HOTBAR_SIZE }, (_, i) => item(`item-s${i}`, `Stone ${i}`))
    const { rerender } = render(<PlayerSheet adventure={{ player: player(full, { head: cap }) }} onClose={() => {}} onAction={() => {}} />)
    expect(screen.getByTestId('worn-refusal')).toHaveTextContent(HANDS_FULL)
    expect(screen.getByRole('button', { name: /^Remove Leather Cap/ })).toBeDisabled()
    rerender(<PlayerSheet adventure={{ player: player(bar(rope), { head: cap }) }} onClose={() => {}} onAction={() => {}} busy note="That didn't work: something." />)
    expect(screen.getByRole('button', { name: /^Remove Leather Cap/ })).toBeDisabled()
    expect(screen.getByTestId('worn-refusal')).toHaveTextContent("That didn't work: something.")
  })

  it('a save from before M22 (no equipment) shows every slot empty', () => {
    render(<PlayerSheet adventure={{ player: player(bar(rope)) }} onClose={() => {}} onAction={() => {}} />)
    expect(within(screen.getByTestId('worn-figure')).getAllByRole('button', { name: /nothing worn$/ })).toHaveLength(6)
    expect(screen.getByTestId('player-worn')).toHaveTextContent('You wear nothing yet.')
  })

  it('shows each number with what worn things add: "Armour 1 (+1)", health against the worn maximum', () => {
    const p = player(bar(rope), { head: cap, fingers: ring })
    render(<PlayerSheet adventure={{ player: p }} onClose={() => {}} onAction={() => {}} />)
    expect(screen.getByTestId('player-stat-armour')).toHaveTextContent(/Armour\s*1\s*\(\+1\)/)
    expect(screen.getByTestId('player-stat-health')).toHaveTextContent(/Health\s*20 \/ 22\s*\(\+2\)/)
    expect(screen.getByTestId('player-stat-wits')).not.toHaveTextContent('(+')
    const view = playerView({ player: p })
    expect(view.maxHp).toBe(22)
    expect(view.rows.find((r) => r.id === 'armour')).toMatchObject({ value: '1', worn: '+1', detail: '0 your own + 1 worn' })
    expect(view.rows.find((r) => r.id === 'health')).toMatchObject({ detail: 'max 20 your own, +2 worn' })
  })
})
