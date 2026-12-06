import { BACKGROUND_ASPECT_VALUE, DEFAULT_SLOTS, SPRITE_PLACEHOLDER_ASPECT, type ClientPlayerAction, type Room } from '@adventure/shared'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { attackWeapon, healingItems, turnOrder } from '../../lib/combat'
import { IDLE, type HotbarSelection } from '../../lib/hotbarSelection'
import { coverLayout } from '../../lib/sceneLayout'
import { adventureDoc } from '../../test/fixtures'
import { combatState, dagger, enemy, potion, sword, tonic } from '../../test/combatFixtures'
import { SceneGeometryContext, makeGeometry } from '../scene/sceneGeometry'
import { CombatControls } from './CombatControls'
import { DeathScreen, EndScreen, FightOverCard } from './CombatOutcome'
import { CombatOverlay, HP_PLATE_HEIGHT } from './CombatOverlay'

const ghoul = enemy('char-5-ghoul', 'Ghoul', { stats: { ...enemy('x', 'x').stats, hp: 5, maxHp: 8 } })
const rat = enemy('char-6-rat', 'Rat', { stats: { ...enemy('x', 'x').stats, hp: 3, maxHp: 4 } })

function controls({ hotbar = [sword, dagger, potion], selection = IDLE as HotbarSelection, targetId = ghoul.id, busy = false } = {}) {
  const onAction = vi.fn<(a: ClientPlayerAction) => void>()
  const onTarget = vi.fn<(id: string) => void>()
  const adv = adventureDoc()
  const combat = combatState([ghoul.id, rat.id], { round: 3 })
  const using = selection.mode === 'use' ? (hotbar.find((it) => it.id === selection.itemId) ?? null) : null
  const target = [ghoul, rat].find((e) => e.id === targetId) ?? null
  render(
    <CombatControls
      combat={combat}
      player={adv.player}
      enemies={[ghoul, rat]}
      order={turnOrder(combat, [ghoul, rat], 'You')}
      target={target}
      onTarget={onTarget}
      weapon={attackWeapon(hotbar, selection, adv.player.stats.damage)}
      healing={healingItems(hotbar)}
      selectedHealing={using && using.attributes.heal > 0 ? using : null}
      busy={busy}
      onAction={onAction}
    />,
  )
  return { onAction, onTarget }
}

describe('CombatControls', () => {
  it('shows round, turn, player HP, turn order and a card per enemy with HP', () => {
    controls()
    const panel = screen.getByTestId('combat-controls')
    expect(panel).toHaveTextContent('Round 3')
    expect(screen.getByRole('status')).toHaveTextContent('Your turn')
    expect(screen.getByLabelText('Your health 14 of 20')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Turn order' })).getAllByRole('listitem').map((li) => li.textContent?.replace('›', ''))).toEqual(['You', 'Ghoul', 'Rat'])
    const cards = screen.getAllByTestId('target-card')
    expect(cards.map((c) => c.textContent)).toEqual(['Ghoul5/8', 'Rat3/4'])
    expect(cards[0]).toHaveAttribute('aria-checked', 'true')
  })

  it('attacks the target with the best weapon; tapping a card retargets', async () => {
    const { onAction, onTarget } = controls()
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('Attack Ghoul with Short Sword (1d6+1, +1 to hit)')
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_attack', targetId: ghoul.id, itemId: sword.id })
    await userEvent.click(screen.getByRole('radio', { name: /Rat/ }))
    expect(onTarget).toHaveBeenCalledWith(rat.id)
  })

  it('a selected hotbar item is swung instead; Defend and Flee are direct actions', async () => {
    const { onAction } = controls({ selection: { mode: 'use', itemId: dagger.id }, targetId: rat.id })
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('Attack Rat with Dagger')
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_attack', targetId: rat.id, itemId: dagger.id })
    await userEvent.click(screen.getByRole('button', { name: 'Defend' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_defend' })
    await userEvent.click(screen.getByRole('button', { name: 'Flee' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_flee' })
  })

  it('bare hands without a weapon', () => {
    controls({ hotbar: [potion] })
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('Attack Ghoul with bare hands (1d3)')
  })

  it('Use item: the only healing item directly, else a picker; disabled with nothing to heal', async () => {
    const one = controls()
    await userEvent.click(screen.getByRole('button', { name: 'Use Healing Draught' }))
    expect(one.onAction).toHaveBeenLastCalledWith({ kind: 'combat_use_item', itemId: potion.id })
  })

  it('Use item with two healing items opens a picker (or uses the selected one)', async () => {
    const { onAction } = controls({ hotbar: [sword, potion, tonic] })
    await userEvent.click(screen.getByRole('button', { name: 'Use item' }))
    await userEvent.click(within(screen.getByRole('group', { name: 'Choose a healing item' })).getByRole('button', { name: /Herb Tonic/ }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_use_item', itemId: tonic.id })
  })

  it('a selected healing item is what Use item uses', async () => {
    const { onAction } = controls({ hotbar: [sword, potion, tonic], selection: { mode: 'use', itemId: tonic.id } })
    expect(screen.getByTestId('attack-weapon')).toHaveTextContent('with Short Sword')
    await userEvent.click(screen.getByRole('button', { name: 'Use Herb Tonic' }))
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'combat_use_item', itemId: tonic.id })
  })

  it('nothing to heal with: Use item is disabled; busy: every action waits', () => {
    controls({ hotbar: [sword], busy: true })
    expect(screen.getByRole('button', { name: 'Use item' })).toBeDisabled()
    for (const name of ['Attack', 'Defend', 'Flee']) expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Enemies act')
  })
})

describe('CombatOverlay', () => {
  const room = {
    id: 'room-1-square',
    slots: DEFAULT_SLOTS.map((s, i) => ({ id: s.id, characterId: null, portrait: { ...s.portrait }, landscape: { ...s.landscape }, i })),
  } as unknown as Room
  const slot0 = room.slots[0]!.id
  const slot1 = room.slots[1]!.id

  function overlay(props: Partial<Parameters<typeof CombatOverlay>[0]> = {}) {
    const geometry = makeGeometry(coverLayout(390, 844, BACKGROUND_ASPECT_VALUE.portrait), 'portrait', room, SPRITE_PLACEHOLDER_ASPECT)
    const onTarget = vi.fn<(id: string) => void>()
    render(
      <SceneGeometryContext.Provider value={geometry}>
        <CombatOverlay enemies={[ghoul, rat]} slotOf={{ [ghoul.id]: slot0, [rat.id]: slot1 }} fallen={[]} targetId={ghoul.id} insets={{ top: 60, bottom: 470 }} feedback={null} onTarget={onTarget} {...props} />
      </SceneGeometryContext.Provider>,
    )
    return { geometry, onTarget }
  }

  it('anchors an HP plate above each enemy head, clamped clear of the header and the sheet', async () => {
    const { geometry, onTarget } = overlay()
    const plates = screen.getAllByTestId('enemy-hp')
    expect(plates.map((p) => p.textContent)).toEqual(['5/8', '3/4'])
    expect(plates[0]).toHaveAttribute('aria-pressed', 'true')
    for (const [i, slot] of [slot0, slot1].entries()) {
      const box = geometry.slotBox(slot)!
      const top = parseFloat(plates[i]!.style.top)
      expect(top).toBeGreaterThanOrEqual(64)
      expect(top + HP_PLATE_HEIGHT).toBeLessThanOrEqual(844 - 470)
      expect(top).toBeLessThanOrEqual(Math.max(64, box.head.y - HP_PLATE_HEIGHT - 2) + 0.01)
      const left = parseFloat(plates[i]!.style.left)
      expect(left + parseFloat(plates[i]!.style.width) / 2).toBeCloseTo(Math.min(Math.max(box.head.x, 4 + 38), 390 - 4 - 38), -1)
    }
    await userEvent.click(plates[1]!)
    expect(onTarget).toHaveBeenCalledWith(rat.id)
  })

  it('shows hit, crit and miss marks on the targets (hits on the player at the top)', () => {
    overlay({
      fallen: [enemy('char-7-bat', 'Bat', { status: 'defeated', slotId: room.slots[2]!.id })],
      feedback: {
        key: '9',
        marks: [
          { targetId: ghoul.id, kind: 'hit', damage: 4 },
          { targetId: 'char-7-bat', kind: 'crit', damage: 9 },
          { targetId: rat.id, kind: 'miss', damage: 0 },
          { targetId: 'player', kind: 'hit', damage: 2 },
        ],
      },
    })
    const marks = screen.getAllByTestId('hit-mark')
    expect(marks.map((m) => [m.dataset.target, m.dataset.kind, m.textContent])).toEqual([
      [ghoul.id, 'hit', '−4'],
      ['char-7-bat', 'crit', 'Crit −9'],
      [rat.id, 'miss', 'Miss'],
      ['player', 'hit', 'You −2'],
    ])
    for (const m of marks) expect(m).toHaveClass('hit-float')
  })
})

describe('fight outcomes', () => {
  it('victory card offers the loot still on the ground', async () => {
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    const onClose = vi.fn<() => void>()
    render(<FightOverCard outcome="victory" loot={[dagger]} hotbarFull={false} busy={false} onAction={onAction} onClose={onClose} />)
    expect(screen.getByTestId('fight-over')).toHaveTextContent('Victory!')
    await userEvent.click(screen.getByRole('button', { name: 'Take Dagger' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'pick_up', itemId: dagger.id })
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('a full hotbar cannot take loot; fleeing has its own title', () => {
    const { unmount } = render(<FightOverCard outcome="victory" loot={[dagger]} hotbarFull busy={false} onAction={() => {}} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Take Dagger' })).toBeDisabled()
    unmount()
    render(<FightOverCard outcome="fled" loot={[]} hotbarFull={false} busy={false} onAction={() => {}} onClose={() => {}} />)
    expect(screen.getByTestId('fight-over')).toHaveTextContent('You got away')
  })

  it('death screen: checkpoint room, HP and lives left', async () => {
    const onContinue = vi.fn<() => void>()
    render(<DeathScreen notice={{ n: 7, livesLeft: 2, cause: 'Struck down by the Ghoul', restored: { roomId: 'room-1-square', hp: 20 } }} roomName="Square" onContinue={onContinue} />)
    expect(screen.getByRole('dialog', { name: 'You fell' })).toBeInTheDocument()
    expect(screen.getByTestId('death-restore')).toHaveTextContent('You wake in Square with 20 HP.')
    expect(screen.getByTestId('lives-left')).toHaveTextContent('2 of 3 lives left')
    expect(screen.getByRole('button', { name: 'Get up' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Get up' }))
    expect(onContinue).toHaveBeenCalled()
  })

  it('end screen after the final defeat', async () => {
    const onRead = vi.fn<() => void>()
    render(<EndScreen adventure={adventureDoc({ status: 'ended', ending: { outcome: 'defeat', summary: 'The bell tolls for you.', turn: 9 } })} onReadStory={onRead} />)
    expect(screen.getByTestId('end-title')).toHaveTextContent('Defeated')
    expect(screen.getByRole('dialog')).toHaveTextContent('The bell tolls for you.')
    expect(screen.getByRole('link', { name: 'Back to your adventures' })).toHaveAttribute('href', '#/')
    await userEvent.click(screen.getByRole('button', { name: 'Read the story' }))
    expect(onRead).toHaveBeenCalled()
  })
})
