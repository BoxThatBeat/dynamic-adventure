import type { ResolvedEvent } from '@adventure/shared'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { attackEvent } from '../../test/combatFixtures'
import { adventureDoc, turnRecord } from '../../test/fixtures'
import { makeNameOf } from '../../lib/dialogue'
import { DiceResults } from './DiceResults'
import { PlayerPanel } from './PlayerPanel'
import { StoryLog } from './StoryLog'
import { TurnInput } from './TurnInput'

describe('TurnInput', () => {
  it('shows who the line is addressed to and can stop addressing them', async () => {
    const onClear = vi.fn<(arg?: unknown) => void>()
    render(<TurnInput value="" onChange={() => {}} onSubmit={() => {}} disabled={false} pending={false} addressee={{ name: 'Mira' }} onClearAddressee={onClear} />)
    expect(screen.getByTestId('addressee')).toHaveTextContent('Talking to Mira')
    expect(screen.getByPlaceholderText('Say something to Mira…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Stop talking to Mira' }))
    expect(onClear).toHaveBeenCalled()
  })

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

describe('StoryLog dialogue (M4)', () => {
  it('shows spoken lines with the speaker, replies with the addressee, and taps', () => {
    const spoke = { type: 'character_spoke' as const, summary: 'Mira: "Hi."', characterId: 'char-1', name: 'Mira', line: 'Hi.', emotion: null, toneHint: '', to: 'player', toName: null }
    render(
      <StoryLog
        turns={[
          turnRecord(1, { input: { kind: 'text', text: 'hello', ref: null, to: 'char-1', item: null }, narration: 'She looks up.', events: [spoke] }),
          turnRecord(2, { input: { kind: 'hotspot', text: 'I examine the rusty lever', ref: 'lever', to: null, item: null }, narration: 'It is stuck.' }),
        ]}
        pending={null}
        expanded
      />,
    )
    expect(screen.getByText('To Mira:')).toBeInTheDocument()
    expect(screen.getByTestId('log-speech')).toHaveTextContent('Mira: “Hi.”')
    expect(screen.getByText('I examine the rusty lever')).toBeInTheDocument()
    expect(screen.queryByText('Mira: "Hi."')).toBeNull() // not repeated under "What happened"
  })
})

describe('StoryLog', () => {
  const turns = [
    turnRecord(0, { input: { kind: 'system', text: 'New adventure', ref: null, to: null, item: null }, narration: 'You arrive.' }),
    turnRecord(1, { input: { kind: 'text', text: 'look around', ref: null, to: null, item: null }, narration: 'You see a well.' }),
    turnRecord(2, { input: { kind: 'action', text: 'Drop Torch', ref: 'drop', to: null, item: null }, narration: 'Traveller drops Torch.' }),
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

describe('PlayerPanel', () => {
  it('shows the ways out as input suggestions (health, gold and lives live in the header)', async () => {
    const adv = adventureDoc()
    const room = {
      id: 'room-1-square',
      name: 'Square',
      description: '',
      exits: [
        { id: 'north', label: 'Lane', targetRoomId: null, locked: false, keyId: null },
        { id: 'stairs-down', label: 'Spiral stairs down to the boathouse', targetRoomId: null, locked: false, keyId: null },
      ],
      hotspots: [],
      slots: [],
      groundItems: [],
      background: { prompt: '', scars: [], variants: { portrait: null, landscape: null } },
      createdTurn: 0,
      createdAct: 1 as const,
      visits: 1,
      usedHotspotIds: [],
    }
    const onSuggest = vi.fn<(t: string) => void>()
    render(<PlayerPanel adventure={adv} room={room} disabled={false} onSuggest={onSuggest} />)
    // M11: health is shown once, in the header, not here.
    expect(screen.queryByLabelText(/health/i)).toBeNull()
    // M12: gold and lives moved to the header, beside the health bar.
    expect(screen.queryByText(/gold/i)).toBeNull()
    expect(screen.queryByText(/lives/i)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'North' }))
    expect(onSuggest).toHaveBeenCalledWith('go north')
    // Slugs from the model read as words; the suggestion keeps the id the engine knows.
    await userEvent.click(screen.getByRole('button', { name: 'Stairs down' }))
    expect(onSuggest).toHaveBeenLastCalledWith('go stairs-down')
  })

  it('M20: a way out to a place already visited carries a small "visited" mark; unexplored and unvisited ones do not', () => {
    const exit = (id: string, targetRoomId: string | null) => ({ id, label: id, targetRoomId, locked: false, keyId: null })
    const room = {
      id: 'room-6-crypt',
      name: 'Crypt',
      description: '',
      exits: [exit('back', 'room-1-square'), exit('stairs', 'room-9-vault'), exit('door', null), exit('well', 'room-4-well')],
      hotspots: [],
      slots: [],
      groundItems: [],
      background: { prompt: '', scars: [], variants: { portrait: null, landscape: null } },
      createdTurn: 0,
      createdAct: 1 as const,
      visits: 1,
      usedHotspotIds: [],
    }
    // The square is known from the first-visit record; the well only as where the player came from
    // (a save from before that record).
    const adv = adventureDoc({ currentRoomId: 'room-6-crypt', previousRoomId: 'room-4-well', firstVisits: [{ roomId: 'room-1-square', turn: 0, act: 1 }] })
    render(<PlayerPanel adventure={adv} room={room} disabled={false} onSuggest={() => {}} />)
    const chips = screen.getAllByTestId('exit-chip')
    expect(chips.map((c) => !!within(c).queryByRole('img', { name: 'visited' }))).toEqual([true, false, false, true])
    expect(screen.getByRole('button', { name: 'Back visited' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Stairs' })).toBeVisible()
  })
})

describe('DiceResults (M6 fight log)', () => {
  const nameOf = makeNameOf({ 'char-5-ghoul': 'Ghoul' })

  it('a hit: d20 face, each modifier, total vs defence, damage dice and HP left', () => {
    render(<DiceResults events={[attackEvent('hit')]} nameOf={nameOf} />)
    const row = screen.getByTestId('attack-result')
    expect(row).toHaveAttribute('data-outcome', 'hit')
    expect(row).toHaveTextContent('You → Ghoul · Short Sword')
    expect(row).toHaveTextContent('Hit · 5')
    expect(row).toHaveTextContent('14 +1 might +1 Short Sword = 16 vs defence 12')
    expect(row).toHaveTextContent('Damage 1d6+1: 4 + 1 = 5 · Ghoul has 3 HP left')
  })

  it('a miss has no damage line; a critical shows doubled dice and the natural 20', () => {
    const { unmount } = render(<DiceResults events={[attackEvent('miss')]} nameOf={nameOf} />)
    const miss = screen.getByTestId('attack-result')
    expect(miss).toHaveAttribute('data-outcome', 'miss')
    expect(miss).toHaveTextContent('Miss')
    expect(miss).toHaveTextContent('3 +1 might +1 Short Sword = 5 vs defence 12')
    expect(miss).not.toHaveTextContent('Damage')
    unmount()
    render(<DiceResults events={[attackEvent('crit')]} nameOf={nameOf} />)
    const crit = screen.getByTestId('attack-result')
    expect(crit).toHaveAttribute('data-outcome', 'crit')
    expect(crit).toHaveTextContent('Critical hit · 9')
    expect(crit).toHaveTextContent('natural 20')
    expect(crit).toHaveTextContent('Damage 2d6+1 (dice doubled): 4 + 4 + 1 = 9 · Ghoul goes down')
  })

  it('enemy attacks on the player, defeat, loot, victory, death and checkpoint in order', () => {
    const events: ResolvedEvent[] = [
      { type: 'combat_started', summary: '', roomId: 'room-1-square', enemyIds: ['char-5-ghoul'], initiative: [{ actorId: 'player', total: 15 } as never, { actorId: 'char-5-ghoul', total: 9 } as never], ambush: false } as never,
      attackEvent('hit', { attackerId: 'char-5-ghoul', targetId: 'player', weapon: 'claws', modifiers: [], targetHpAfter: 9 }),
      { type: 'defended', summary: '', bonus: 2 } as never,
      { type: 'character_defeated', summary: '', characterId: 'char-5-ghoul', name: 'Ghoul', droppedItemIds: ['item-9-fang'] },
      { type: 'combat_ended', summary: '', outcome: 'victory', enemyIds: ['char-5-ghoul'] },
      { type: 'player_died', summary: '', deaths: 1, livesLeft: 2, cause: 'Ghoul', kind: 'died' },
      { type: 'checkpoint_restored', summary: '', roomId: 'room-1-square', hp: 20 },
    ]
    render(<DiceResults events={events} nameOf={nameOf} />)
    const rows = screen.getAllByRole('listitem').map((li) => li.getAttribute('data-testid'))
    // M12: waking again is a health notice under the entry (always shown), not a dice row.
    expect(rows).toEqual(['combat-start', 'attack-result', 'combat-defend', 'combat-defeated', 'combat-end', 'combat-death'])
    expect(screen.getByTestId('combat-start')).toHaveTextContent('Initiative: You 15, Ghoul 9')
    expect(screen.getByTestId('attack-result')).toHaveTextContent('Ghoul → You · claws')
    expect(screen.getByTestId('attack-result')).toHaveTextContent('you have 9 HP left')
    expect(screen.getByTestId('combat-defeated')).toHaveTextContent('Ghoul is defeated and drops something.')
    expect(screen.getByTestId('combat-end')).toHaveTextContent('Victory!')
    expect(screen.getByTestId('combat-death')).toHaveTextContent('2 lives left')
    expect(screen.queryByTestId('combat-restore')).toBeNull()
  })
})

describe('StoryLog scrolling (M16)', () => {
  it('follows the newest entry inside its own scroll box only, never scrolling the page around it', () => {
    const intoView = vi.fn<() => void>()
    const scrollTo = vi.fn<(opts: ScrollToOptions) => void>()
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    const saved = { intoView: Element.prototype.scrollIntoView, scrollTo: Element.prototype.scrollTo }
    Element.prototype.scrollIntoView = intoView
    Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 900 })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 300 })
    try {
      render(
        <div data-log-scroll>
          <StoryLog turns={[turnRecord(0), turnRecord(1)]} pending="go north" expanded />
        </div>,
      )
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 600 }))
      expect(intoView).not.toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = saved.intoView
      Element.prototype.scrollTo = saved.scrollTo
      delete proto.scrollHeight
      delete proto.clientHeight
    }
  })
})
