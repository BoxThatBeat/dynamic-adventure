import type { EventOf, Item } from '@adventure/shared'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { journalView, neededItems, objectiveToasts, toastFor } from '../../lib/objectives'
import { potion, torch } from '../../test/combatFixtures'
import { adventureDoc, gate, objective, turnRecord } from '../../test/fixtures'
import { DeathScreen } from '../combat/CombatOutcome'
import { ItemPanel } from '../items/ItemPanel'
import { JournalButton, JournalSheet, ObjectiveToasts, QuestIntro } from './Journal'

const side = objective({
  id: 'obj-2',
  kind: 'secondary',
  title: 'The lost satchel',
  description: 'Mira dropped her satchel by the well.',
  steps: [{ act: 1, gates: [gate('g1', 'Bring the satchel to Mira', { type: 'deliver_item' })], completedTurn: null }],
  giverCharacterId: 'char-1-mira',
  reward: { gold: 5, item: null, label: 'a purse of coin' },
  failConditions: [],
})

describe('journal (M11)', () => {
  it('shows the main quest with this chapter\'s ticks and its warning, side quests and past ones, without numbers', async () => {
    const adv = adventureDoc({
      objectives: [
        objective(),
        side,
        objective({ id: 'obj-3', kind: 'secondary', title: 'A song for the ferryman', status: 'expired', closedReason: 'the moment has passed', closedTurn: 4, failConditions: [] }),
        objective({ id: 'obj-4', kind: 'secondary', title: 'Old debts', status: 'completed', closedTurn: 5, failConditions: [] }),
      ],
    })
    const onClose = vi.fn<() => void>()
    render(<JournalSheet view={journalView(adv, { 'char-1-mira': 'Mira' })} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Journal' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Close the journal' })).toHaveFocus()

    const main = screen.getByTestId('journal-main')
    expect(main).toHaveTextContent('Ring the sunken bell')
    const steps = within(main).getAllByRole('listitem').filter((li) => li.hasAttribute('data-step-state'))
    expect(steps.map((li) => [li.getAttribute('data-step-state'), li.textContent])).toEqual([
      ['done', '✓Find the bell rope(done)'],
      ['open', 'Reach the bell tower(to do)'],
    ])
    // Later chapters are not spoiled.
    expect(main).not.toHaveTextContent('Win the keeper over')
    expect(within(main).getByTestId('quest-warning')).toHaveTextContent('Keep Mira alive: if they fall, the quest is lost.')

    const quests = screen.getAllByTestId('journal-quest')
    expect(quests).toHaveLength(1)
    expect(quests[0]).toHaveTextContent('Asked by Mira')
    expect(quests[0]).toHaveTextContent('Reward: a purse of coin')
    const past = screen.getByTestId('journal-past')
    expect(past).not.toHaveAttribute('open')
    expect(within(past).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Done: Old debts', 'Passed by: A song for the ferryman (the moment has passed)'])
    expect(dialog.textContent).not.toMatch(/\d/)

    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('the button names what it opens; the intro shows the quest and its warning', async () => {
    const onOpen = vi.fn<() => void>()
    render(<JournalButton onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: 'Journal: your quests' }))
    expect(onOpen).toHaveBeenCalled()
    const view = journalView(adventureDoc({ objectives: [objective()] }))
    const onClose = vi.fn<() => void>()
    render(<QuestIntro quest={view.main!} onOpen={onOpen} onClose={onClose} />)
    const intro = screen.getByRole('region', { name: 'Ring the sunken bell' })
    expect(intro).toHaveTextContent('The bell must ring before the tide turns.')
    expect(intro).toHaveTextContent('Keep Mira alive')
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('toasts: added, progress, completed, failed and expired speak; placed, waived and setback stay quiet', () => {
    const ev = (change: EventOf<'objective_updated'>['change'], detail = ''): EventOf<'objective_updated'> => ({
      type: 'objective_updated',
      summary: '',
      objectiveId: 'obj-2',
      objectiveKind: 'secondary',
      change,
      title: 'The lost satchel',
      gateId: null,
      detail,
    })
    expect(toastFor(ev('added'))).toEqual({ text: 'New quest: The lost satchel', tone: 'new' })
    expect(toastFor(ev('progress', 'Bring the satchel to Mira'))).toEqual({ text: 'Bring the satchel to Mira', tone: 'progress' })
    expect(toastFor(ev('completed'))).toEqual({ text: 'Quest complete: The lost satchel', tone: 'done' })
    expect(toastFor(ev('failed'))).toEqual({ text: 'Quest failed: The lost satchel', tone: 'lost' })
    expect(toastFor(ev('expired'))).toEqual({ text: 'The chance has passed: The lost satchel', tone: 'lost' })
    for (const quiet of ['placed', 'waived', 'setback'] as const) expect(toastFor(ev(quiet))).toBeNull()
    const toasts = objectiveToasts(turnRecord(6, { events: [ev('progress', 'Bring the satchel to Mira'), ev('completed')] }))
    expect(toasts.map((t) => t.key)).toEqual(['6:0', '6:1'])
    render(<ObjectiveToasts toasts={toasts} />)
    const region = screen.getByTestId('objective-toasts')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region.className).toContain('pointer-events-none')
    expect(screen.getAllByTestId('objective-toast').map((t) => t.textContent)).toEqual(['✓Bring the satchel to Mira', '✓Quest complete: The lost satchel'])
  })

  it('a quest item has no Drop, Combine or Drink, and says why; it cannot be the second input either', async () => {
    const map: Item = { ...potion, id: 'item-3-old-map', name: 'Old Map', description: 'Creased and stained.' }
    const rope: Item = { ...torch, id: 'item-4-rope', name: 'Rope' }
    const needed = neededItems(adventureDoc({ objectives: [objective({ steps: [{ act: 1, gates: [gate('g1', 'Keep the map', { type: 'has_item', room: null, item: { kind: 'item', name: 'Old Map', id: map.id } })], completedTurn: null }] })] }))
    expect([...needed]).toEqual([[map.id, 'Ring the sunken bell']])
    const props = { hotbar: [map, rope], onSelectionChange: () => {}, onAction: () => {}, onCombine: () => {}, inCombat: false, disabled: false, needed }
    const { rerender } = render(<ItemPanel {...props} selection={{ mode: 'use', itemId: map.id }} />)
    expect(screen.getByTestId('item-needed')).toHaveTextContent('Needed for the quest “Ring the sunken bell”')
    for (const name of [/Drop/, /Combine/, /Drink|Eat|Use/]) expect(screen.queryByRole('button', { name })).toBeNull()
    rerender(<ItemPanel {...props} selection={{ mode: 'use', itemId: rope.id }} />)
    expect(screen.getByRole('button', { name: /Drop/ })).toBeInTheDocument()
    rerender(<ItemPanel {...props} selection={{ mode: 'combine', itemId: rope.id, secondId: map.id }} />)
    expect(screen.getByRole('button', { name: 'Combine' })).toBeDisabled()
    expect(screen.getByTestId('item-needed')).toBeInTheDocument()
  })

  it('losing the main quest uses the death screen with its own words', () => {
    render(<DeathScreen notice={{ n: 9, livesLeft: 1, cause: 'Mira has fallen', restored: { roomId: 'room-1-square', hp: 20 }, kind: 'objective_lost' }} roomName="Square" onContinue={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'The quest is lost' })).toHaveTextContent('Mira has fallen, and with them the quest.')
    expect(screen.getByTestId('death-restore')).toHaveTextContent('Time turns back. You find yourself in Square with 20 HP, and all is as it was.')
    expect(screen.getByTestId('lives-left')).toHaveTextContent('1 of 3 lives left')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
