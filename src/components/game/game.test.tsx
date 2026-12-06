import type { ClientPlayerAction } from '@adventure/shared'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { adventureDoc, turnRecord } from '../../test/fixtures'
import { CombatPanel } from './CombatPanel'
import { PlayerPanel } from './PlayerPanel'
import { StoryLog } from './StoryLog'
import { TurnInput } from './TurnInput'

describe('TurnInput', () => {
  it('sends trimmed text on Enter and keeps it (parent clears on success)', async () => {
    const onSubmit = vi.fn<(text: string) => void>()
    const onChange = vi.fn<(v: string) => void>()
    render(<TurnInput value="  go north " onChange={onChange} onSubmit={onSubmit} disabled={false} pending={false} />)
    await userEvent.type(screen.getByLabelText('Your action'), '{Enter}')
    expect(onSubmit).toHaveBeenCalledWith('go north')
  })

  it('cannot send while pending or empty', async () => {
    const onSubmit = vi.fn<(text: string) => void>()
    const { rerender } = render(<TurnInput value="look" onChange={() => {}} onSubmit={onSubmit} disabled={false} pending />)
    expect(screen.getByRole('button')).toBeDisabled()
    rerender(<TurnInput value="   " onChange={() => {}} onSubmit={onSubmit} disabled={false} pending={false} />)
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })
})

describe('StoryLog', () => {
  const turns = [
    turnRecord(0, { input: { kind: 'system', text: 'New adventure', ref: null }, narration: 'You arrive.' }),
    turnRecord(1, { input: { kind: 'text', text: 'look around', ref: null }, narration: 'You see a well.' }),
    turnRecord(2, { input: { kind: 'action', text: 'Drop Torch', ref: 'drop' }, narration: 'Traveller drops Torch.' }),
  ]

  it('shows inputs and narration in order, plus the pending input', () => {
    render(<StoryLog turns={turns} pending="go north" expanded />)
    expect(screen.getAllByTestId('log-entry')).toHaveLength(3)
    expect(screen.getByText('look around')).toBeInTheDocument()
    expect(screen.getByText('Drop Torch')).toBeInTheDocument()
    expect(screen.getByTestId('log-pending')).toHaveTextContent(/go north.*The story unfolds/)
  })

  it('shows only the latest entry when the log is hidden', () => {
    render(<StoryLog turns={turns} pending={null} expanded={false} />)
    expect(screen.getAllByTestId('log-entry')).toHaveLength(1)
    expect(screen.getByText('Traveller drops Torch.')).toBeInTheDocument()
  })
})

const torch = {
  id: 'item-2-torch',
  name: 'Torch',
  description: 'Burning.',
  class: 'tool' as const,
  tags: [],
  attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 0, keyId: null },
  sprite: { prompt: '', assetId: null },
  origin: 'start' as const,
  createdTurn: 0,
  clamped: false,
}
const tonic = { ...torch, id: 'item-3-tonic', name: 'Tonic', class: 'consumable' as const, attributes: { ...torch.attributes, heal: 5, uses: 2 } }

describe('PlayerPanel', () => {
  it('offers use/drop for items and pick-up for ground items', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    const adv = adventureDoc()
    adv.player.hotbar[0] = torch
    adv.player.hotbar[1] = tonic
    const room = {
      id: 'room-1-square',
      name: 'Square',
      description: '',
      exits: [{ id: 'north', label: 'Lane', targetRoomId: null, locked: false, keyId: null }],
      hotspots: [],
      slots: [],
      groundItems: [{ ...torch, id: 'item-4-rope', name: 'Rope' }],
      background: { prompt: '', scars: [], variants: { portrait: null, landscape: null } },
      createdTurn: 0,
      createdAct: 1 as const,
      visits: 1,
    }
    const onSuggest = vi.fn<(t: string) => void>()
    render(<PlayerPanel adventure={adv} room={room} disabled={false} onAction={onAction} onSuggest={onSuggest} />)
    expect(screen.getByLabelText('Health 14 of 20')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tonic' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'consume', itemId: 'item-3-tonic' })
    await userEvent.click(screen.getByRole('button', { name: 'Torch' }))
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'drop', itemId: 'item-2-torch' })
    await userEvent.click(screen.getByRole('button', { name: 'Pick up Rope' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'pick_up', itemId: 'item-4-rope' })
    await userEvent.click(screen.getByRole('button', { name: /north/ }))
    expect(onSuggest).toHaveBeenCalledWith('go north')
  })
})

describe('CombatPanel', () => {
  it('attacks a chosen enemy with the selected weapon, defends and flees', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    const sword = { ...torch, id: 'item-1-sword', name: 'Sword', class: 'weapon' as const, attributes: { ...torch.attributes, damage: { count: 1, sides: 6, bonus: 0 } } }
    const adv = adventureDoc({
      combat: { roomId: 'room-1-square', round: 2, order: [], turnIndex: 0, enemyIds: ['char-5-ghoul'], playerDefending: false, startedTurn: 3 },
    })
    adv.player.hotbar[0] = sword
    const ghoul = {
      id: 'char-5-ghoul',
      name: 'Ghoul',
      status: 'active',
      hostile: true,
      stats: { maxHp: 8, hp: 5 },
    } as never
    render(<CombatPanel adventure={adv} characters={[ghoul]} disabled={false} onAction={onAction} />)
    expect(screen.getByText(/round 2/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Attack Ghoul (5/8)' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_attack', targetId: 'char-5-ghoul', itemId: 'item-1-sword' })
    await userEvent.selectOptions(screen.getByRole('combobox'), 'bare hands')
    await userEvent.click(screen.getByRole('button', { name: /Attack Ghoul/ }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_attack', targetId: 'char-5-ghoul', itemId: null })
    await userEvent.click(screen.getByRole('button', { name: 'Defend' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_defend' })
    await userEvent.click(screen.getByRole('button', { name: 'Flee' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_flee' })
  })
})
