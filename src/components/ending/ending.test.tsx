import { ENDING_OUTCOMES, MAX_SAVES, PACING, type EndingOutcome } from '@adventure/shared'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { RecapState } from '../../hooks/useRecap'
import { parseRoute, hrefFor } from '../../lib/route'
import { adventureDoc, objective } from '../../test/fixtures'
import { firestoreMock } from '../../test/firestoreMock'
import { ProgressCue } from '../game/ProgressCue'
import { SaveList } from '../SaveList'
import { EndingScreen } from './EndingScreen'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../../firebase', () => ({ db: {} }))

const stats = { turns: 31, rooms: 6, characters: 4, fights: 2, crafts: 1, deaths: 1 }
const ready: RecapState = { status: 'ready', error: null, recap: { turns: [], rooms: {}, characters: {}, stats, epilogue: 'Epilogue text.' } }
const ended = (outcome: EndingOutcome) => adventureDoc({ status: 'ended', turn: 31, act: 3, ending: { outcome, summary: `Summary of ${outcome}.`, turn: 31 } })

function renderEnding(outcome: EndingOutcome, over: Partial<Parameters<typeof EndingScreen>[0]> = {}) {
  const props = {
    adventure: ended(outcome),
    epilogue: 'You walk home under a red sky.',
    recap: ready,
    savesUsed: 2,
    onClose: vi.fn<() => void>(),
    onStorybook: vi.fn<() => void>(),
    onNewAdventure: vi.fn<() => void>(),
    onDelete: vi.fn<(thenNew: boolean) => Promise<void>>(async () => {}),
    ...over,
  }
  render(<EndingScreen {...props} />)
  return props
}

describe('EndingScreen (M7)', () => {
  const titles: Record<EndingOutcome, string> = { victory: 'Victory', bittersweet: 'A bittersweet end', tragedy: 'A tragic end', defeat: 'Defeated' }
  for (const outcome of ENDING_OUTCOMES) {
    it(`${outcome}: title, epilogue, stats and actions`, async () => {
      const p = renderEnding(outcome)
      expect(screen.getByRole('dialog', { name: titles[outcome] })).toHaveAttribute('data-outcome', outcome)
      expect(screen.getByTestId('epilogue')).toHaveTextContent('You walk home under a red sky.')
      const statsEl = screen.getByTestId('end-stats')
      for (const t of ['turns31', 'places6', 'met4', 'fights2', 'craft1', 'death1']) expect(statsEl).toHaveTextContent(t)
      await userEvent.click(screen.getByRole('button', { name: 'Storybook' }))
      expect(p.onStorybook).toHaveBeenCalled()
      await userEvent.click(screen.getByRole('button', { name: 'Read the story' }))
      expect(p.onClose).toHaveBeenCalled()
      await userEvent.click(screen.getByRole('button', { name: 'Start a new adventure' }))
      expect(p.onNewAdventure).toHaveBeenCalled()
      expect(screen.getByRole('link', { name: /Back to your adventures/ })).toHaveAttribute('href', '#/')
    })
  }

  it('falls back to the ending summary when there is no epilogue narration, and shows known numbers while counting', () => {
    renderEnding('victory', { epilogue: '', recap: { status: 'loading', recap: null, error: null } })
    expect(screen.getByTestId('epilogue')).toHaveTextContent('Summary of victory.')
    expect(screen.getByTestId('end-stats')).toHaveTextContent('turns31')
    expect(screen.getByTestId('end-stats')).toHaveTextContent('places…')
  })

  it('a finished save still uses a slot: when all are full it offers delete-and-start-new', async () => {
    const p = renderEnding('tragedy', { savesUsed: MAX_SAVES })
    expect(screen.queryByRole('button', { name: 'Start a new adventure' })).toBeNull()
    expect(screen.getByTestId('saves-full')).toHaveTextContent(`All ${MAX_SAVES} save slots are in use`)
    await userEvent.click(screen.getByRole('button', { name: 'Delete it and start a new adventure' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete and start new' }))
    await waitFor(() => expect(p.onDelete).toHaveBeenCalledWith(true))
  })

  it('can delete the finished adventure when slots are free, and shows a failure', async () => {
    const p = renderEnding('victory', { onDelete: vi.fn<(thenNew: boolean) => Promise<void>>(async () => Promise.reject(new Error('offline'))) })
    await userEvent.click(screen.getByRole('button', { name: 'Delete this adventure' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('offline'))
    expect(p.onDelete).toHaveBeenCalledWith(false)
  })

  it('M11: completed quests are listed; a defeat by a lost quest says so', () => {
    const done = { ...ended('victory'), objectives: [objective({ status: 'completed' }), objective({ id: 'obj-2', kind: 'secondary', title: 'The lost satchel', status: 'completed' }), objective({ id: 'obj-3', kind: 'secondary', title: 'Old debts', status: 'expired' })] }
    const { unmount } = render(<EndingScreen adventure={done} epilogue="" recap={ready} savesUsed={1} onClose={() => {}} onStorybook={() => {}} onNewAdventure={() => {}} onDelete={async () => {}} />)
    const quests = screen.getByTestId('end-quests')
    expect(quests).toHaveTextContent('Quests completed')
    expect([...quests.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['✓Ring the sunken bell', '✓The lost satchel'])
    unmount()
    renderEnding('defeat', { adventure: { ...ended('defeat'), objectives: [objective({ status: 'failed', closedReason: 'Mira has fallen' })] } })
    expect(screen.getByText('Your quest was lost for good.')).toBeInTheDocument()
    expect(screen.queryByTestId('end-quests')).toBeNull()
  })
})

describe('ProgressCue (M7)', () => {
  it('shows the current act and its title, never later ones, and no tension (M11)', () => {
    const adv = adventureDoc({ act: 2, turn: 12, actStartedTurn: 8, tension: 62, outline: { acts: [1, 2, 3].map((i) => ({ title: `Title ${i}`, summary: '', goal: `Goal ${i}`, beats: [] })) } })
    render(<ProgressCue adventure={adv} />)
    const cue = screen.getByTestId('progress-cue')
    expect(cue).toHaveAccessibleName('Act II of III: Title 2.')
    expect(cue).toHaveTextContent('Act II · Title 2')
    expect(cue).not.toHaveTextContent('Title 3')
    expect(cue.querySelector('[data-tension]')).toBeNull()
    expect(cue.querySelectorAll('[data-act-pip]')).toHaveLength(3)
  })

  it('marks the finale once the ending is allowed or the wrap-up starts', () => {
    render(<ProgressCue adventure={adventureDoc({ act: 3, turn: PACING.softTurnLimit, actStartedTurn: 30, tension: 90 })} />)
    expect(screen.getByTestId('progress-cue')).toHaveTextContent('Finale')
    expect(screen.getByTestId('progress-cue')).toHaveAccessibleName(/the finale/)
  })
})

describe('finished saves on the saves screen (M7)', () => {
  it('are marked with their outcome and offer the ending and the storybook (M15)', async () => {
    const onStorybook = vi.fn<(id: string) => void>()
    const onResume = vi.fn<(id: string) => void>()
    render(
      <SaveList
        saves={[
          { id: 'done', adventure: ended('bittersweet') },
          { id: 'live', adventure: adventureDoc({ title: 'Ongoing' }) },
        ]}
        onResume={onResume}
        onStorybook={onStorybook}
        onNew={() => {}}
        onRename={async () => {}}
        onDelete={async () => {}}
      />,
    )
    const done = screen.getByRole('article', { name: 'The Sunken Bell' })
    expect(done).toHaveAttribute('data-status', 'ended')
    expect(screen.getByTestId('finished-badge')).toHaveTextContent('Finished')
    expect(screen.getByTestId('finished-badge')).toHaveTextContent('A bittersweet end')
    await userEvent.click(screen.getByRole('button', { name: 'View ending' }))
    expect(onResume).toHaveBeenCalledWith('done')
    await userEvent.click(screen.getByRole('button', { name: 'Storybook of The Sunken Bell' }))
    expect(onStorybook).toHaveBeenCalledWith('done')
    // Only finished saves have a storybook.
    expect(screen.getAllByRole('button', { name: /^Storybook of/ })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Resume' })).toHaveLength(1)
  })

  it('the storybook route round-trips; an old postcard address opens the storybook (M15)', () => {
    expect(parseRoute('#/story/abc_1')).toEqual({ name: 'storybook', adventureId: 'abc_1', from: 'saves' })
    expect(parseRoute('#/story/abc_1/from-ending')).toEqual({ name: 'storybook', adventureId: 'abc_1', from: 'ending' })
    expect(hrefFor({ name: 'storybook', adventureId: 'x', from: 'ending' })).toBe('#/story/x/from-ending')
    expect(hrefFor({ name: 'storybook', adventureId: 'x', from: 'saves' })).toBe('#/story/x')
    expect(parseRoute('#/play/abc_1/postcard')).toEqual({ name: 'storybook', adventureId: 'abc_1', from: 'saves' })
    expect(parseRoute('#/play/abc_1')).toEqual({ name: 'play', adventureId: 'abc_1' })
    expect(parseRoute('#/story/bad id')).toEqual({ name: 'saves' })
  })
})
