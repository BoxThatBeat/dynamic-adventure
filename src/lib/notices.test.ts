import type { ResolvedEvent } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { HOTBAR_SIZE } from '@adventure/shared'
import { adventureDoc } from '../test/fixtures'
import { INPUT_REJECTED_TOAST, noticesOf } from './notices'
import { playerView } from './playerView'

const change = (stat: string, delta: number, cause: string, kind: string, before = 10): ResolvedEvent =>
  ({ type: 'player_changed', summary: '', stat, before, after: before + delta, delta, cause, kind }) as ResolvedEvent

describe('notices (M12)', () => {
  it('names every change with its cause, numbers allowed', () => {
    const n = noticesOf([change('hp', -3, 'the falling beam', 'harm'), change('gold', 5, 'the traveller’s reward', 'reward')])
    expect(n.map((x) => [x.text, x.tone])).toEqual([
      ['−3 health: the falling beam', 'loss'],
      ['+5 gold: the traveller’s reward', 'gain'],
    ])
  })

  it('adds up repeats of the same cause, keeps order, and gives growth one notice of its own', () => {
    const events: ResolvedEvent[] = [
      change('hp', -2, 'the Goblin’s club', 'harm'),
      { type: 'turn_started', summary: '', turn: 2, act: 1 } as ResolvedEvent,
      change('hp', -4, 'the Goblin’s club', 'harm'),
      change('maxHp', 4, 'the spring’s blessing', 'growth'),
      change('hp', 4, 'the spring’s blessing', 'growth'),
      { type: 'item_removed', summary: '', itemId: 'i', itemName: 'Vial', cause: 'consumed', toCharacterId: null, payment: 0 } as ResolvedEvent,
      { type: 'item_removed', summary: '', itemId: 'j', itemName: 'Glass Lens', cause: 'broken', toCharacterId: null, payment: 0 } as ResolvedEvent,
      { type: 'item_removed', summary: '', itemId: 'k', itemName: 'Ring', cause: 'taken', toCharacterId: 'c', payment: 0 } as ResolvedEvent,
    ]
    expect(noticesOf(events, 't:').map((x) => [x.key, x.text, x.tone])).toEqual([
      ['t:0', '−6 health: the Goblin’s club', 'loss'],
      ['t:3', 'You grew stronger: +4 max health (the spring’s blessing)', 'growth'],
      ['t:5', 'Vial is spent', 'item'],
      ['t:6', 'Glass Lens broke', 'item'],
    ])
  })

  it('drops changes that cancel out, and has the rejected-input text exactly as asked', () => {
    expect(noticesOf([change('gold', -4, 'a deal', 'trade'), change('gold', 4, 'a deal', 'trade')])).toEqual([])
    expect(INPUT_REJECTED_TOAST).toBe('Input rejected — please allow the storyteller to direct the story.')
  })
})

describe('player view (M12)', () => {
  it('explains every number, with armour and weapon from the hotbar', () => {
    const adv = adventureDoc()
    const item = (over: object) => ({
      id: 'item-1-mail',
      name: 'Chain Mail',
      description: '',
      class: 'misc',
      tags: [],
      attributes: { damage: null, attackBonus: 0, armor: 2, heal: 0, uses: null, value: 0, keyId: null },
      sprite: { prompt: '', assetId: null },
      origin: 'start',
      createdTurn: 0,
      clamped: false,
      ...over,
    })
    adv.player.hotbar = Array.from({ length: HOTBAR_SIZE }, () => null)
    adv.player.hotbar[0] = item({}) as never
    adv.player.hotbar[1] = item({ id: 'item-2-axe', name: 'Axe', class: 'weapon', attributes: { damage: { count: 1, sides: 8, bonus: 1 }, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 0, keyId: null } }) as never
    adv.player.deaths = 1
    adv.player.growth = [{ turn: 5, act: 1, stat: 'might', amount: 1, reason: 'weeks of drills' }]
    const v = playerView(adv)
    expect(v.name).toBe('Traveller')
    expect(v.rows.map((r) => r.id)).toEqual(['health', 'might', 'agility', 'wits', 'armour', 'weapon', 'gold', 'lives'])
    const row = (id: string) => v.rows.find((r) => r.id === id)!
    expect(row('health').value).toBe('14 / 20')
    expect(row('armour')).toMatchObject({ value: '2', detail: '0 your own + 2 from Chain Mail' })
    expect(row('weapon').value).toMatch(/1d8\+1/)
    expect(row('lives').value).toBe('2 / 3')
    for (const r of v.rows) expect(r.explain.length).toBeGreaterThan(10)
    expect(v.growth).toEqual(['+1 might: weeks of drills'])
  })

  it('reads a save from before M12 (no growth list)', () => {
    const adv = adventureDoc()
    delete (adv.player as { growth?: unknown }).growth
    expect(playerView(adv).growth).toEqual([])
  })
})
