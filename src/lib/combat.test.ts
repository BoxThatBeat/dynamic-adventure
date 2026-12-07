import { HOTBAR_SIZE, MAX_DRAWN_VARIANTS_PER_CHARACTER, type Item, type ResolvedEvent } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { attackEvent, combatState, dagger, enemy, potion, sword, tonic, torch } from '../test/combatFixtures'
import { turnRecord } from '../test/fixtures'
import {
  MAX_SPRITE_CHAIN,
  activeEnemies,
  attackWeapon,
  bestWeapon,
  combatEnding,
  deathNotice,
  firstReady,
  healingItems,
  hitFeedback,
  pickTarget,
  spriteChain,
  turnOrder,
} from './combat'
import { CROSSFADE_IDLE, crossfade } from './crossfade'
import { IDLE } from './hotbarSelection'

const UNARMED = { count: 1, sides: 3, bonus: 0 }
const bar = (...items: (Item | null)[]) => Array.from({ length: HOTBAR_SIZE }, (_, i) => items[i] ?? null)

describe('targets', () => {
  const ghoul = enemy('char-5-ghoul', 'Ghoul')
  const rat = enemy('char-6-rat', 'Rat')
  const fallen = enemy('char-7-bat', 'Bat', { status: 'defeated' })
  const calmed = enemy('char-8-wolf', 'Wolf', { hostile: false })

  it('lists enemies still fighting in fight order', () => {
    const c = combatState(['char-6-rat', 'char-7-bat', 'char-5-ghoul', 'char-8-wolf'])
    expect(activeEnemies(c, [ghoul, rat, fallen, calmed]).map((e) => e.name)).toEqual(['Rat', 'Ghoul'])
    expect(activeEnemies(null, [ghoul])).toEqual([])
  })

  it('keeps the chosen target while it fights, else falls back to the first enemy', () => {
    expect(pickTarget([ghoul, rat], 'char-6-rat')).toBe(rat)
    expect(pickTarget([ghoul, rat], 'char-7-bat')).toBe(ghoul)
    expect(pickTarget([ghoul], null)).toBe(ghoul)
    expect(pickTarget([], 'char-5-ghoul')).toBeNull()
  })

  it('turn order marks the player as acting and struck-out enemies', () => {
    const c = combatState(['char-5-ghoul', 'char-7-bat'])
    expect(turnOrder(c, [ghoul, fallen], 'You')).toEqual([
      { id: 'player', name: 'You', current: true, player: true, out: false },
      { id: 'char-5-ghoul', name: 'Ghoul', current: false, player: false, out: false },
      { id: 'char-7-bat', name: 'Bat', current: false, player: false, out: true },
    ])
  })
})

describe('weapon selection', () => {
  it('best weapon by average damage plus attack bonus', () => {
    expect(bestWeapon(bar(dagger, torch, sword))).toBe(sword)
    expect(bestWeapon(bar(torch, potion))).toBeNull()
  })

  it('Attack uses the selected item, else the best weapon, else bare hands', () => {
    expect(attackWeapon(bar(dagger, sword), IDLE, UNARMED)).toMatchObject({ item: sword, label: 'Short Sword', detail: '1d6+1, +1 to hit', chosen: false })
    expect(attackWeapon(bar(dagger, sword), { mode: 'use', itemId: dagger.id }, UNARMED)).toMatchObject({ item: dagger, label: 'Dagger', detail: '1d4', chosen: true })
    // Anything can be swung: a torch is improvised (unarmed damage).
    expect(attackWeapon(bar(torch, sword), { mode: 'use', itemId: torch.id }, UNARMED)).toMatchObject({ item: torch, label: 'Torch (improvised)', detail: '1d3', chosen: true })
    // A selected healing item is for Use item, not for hitting people.
    expect(attackWeapon(bar(potion, dagger), { mode: 'use', itemId: potion.id }, UNARMED)).toMatchObject({ item: dagger, chosen: false })
    expect(attackWeapon(bar(potion), IDLE, UNARMED)).toEqual({ item: null, label: 'bare hands', detail: '1d3', chosen: false })
  })

  it('healing items are the ones Use item accepts', () => {
    expect(healingItems(bar(sword, potion, null, tonic))).toEqual([potion, tonic])
  })
})

describe('log-driven feedback', () => {
  it('one mark per target: crit beats hit beats miss and damage adds up', () => {
    const events: ResolvedEvent[] = [
      attackEvent('miss'),
      attackEvent('hit', { damage: 3 }),
      attackEvent('crit', { targetId: 'char-6-rat', damage: 9 }),
      attackEvent('miss', { attackerId: 'char-5-ghoul', targetId: 'player' }),
    ]
    expect(hitFeedback(turnRecord(5, { events }))).toEqual([
      { targetId: 'char-5-ghoul', kind: 'hit', damage: 3 },
      { targetId: 'char-6-rat', kind: 'crit', damage: 9 },
      { targetId: 'player', kind: 'miss', damage: 0 },
    ])
    expect(hitFeedback(null)).toEqual([])
  })

  it('death notice with the restored checkpoint (null on the final death)', () => {
    const died = { type: 'player_died', summary: '', deaths: 1, livesLeft: 2, cause: 'Ghoul', kind: 'died' } as const satisfies ResolvedEvent
    const restored: ResolvedEvent = { type: 'checkpoint_restored', summary: '', roomId: 'room-1-square', hp: 20 }
    expect(deathNotice(turnRecord(7, { events: [died, restored] }))).toEqual({ n: 7, livesLeft: 2, cause: 'Ghoul', restored: { roomId: 'room-1-square', hp: 20 }, kind: 'died' })
    // M11: losing the main quest runs the same flow; the notice carries the kind for the words.
    expect(deathNotice(turnRecord(10, { events: [{ ...died, kind: 'objective_lost' }, restored] }))?.kind).toBe('objective_lost')
    expect(deathNotice(turnRecord(8, { events: [{ ...died, livesLeft: 0 }] }))?.restored).toBeNull()
    expect(deathNotice(turnRecord(9))).toBeNull()
  })

  it('fight ending collects the loot the defeated dropped', () => {
    const events: ResolvedEvent[] = [
      { type: 'character_defeated', summary: '', characterId: 'char-5-ghoul', name: 'Ghoul', droppedItemIds: ['item-9-fang'] },
      { type: 'combat_ended', summary: '', outcome: 'victory', enemyIds: ['char-5-ghoul'] },
    ]
    expect(combatEnding(turnRecord(4, { events }))).toEqual({ outcome: 'victory', lootIds: ['item-9-fang'] })
    expect(combatEnding(turnRecord(4))).toBeNull()
  })
})

describe('sprite variants', () => {
  const variant = (key: string, parentKey: string | null) => ({ key, description: key, editPrompt: key, parentKey, assetId: `sprite-${key}`, createdTurn: 1, drawn: true })

  it('chain runs from the active variant back to the base, padded to a fixed length', () => {
    const c = enemy('char-5-ghoul', 'Ghoul', {
      sprite: { prompt: 'g', assetId: 'sprite-base', variants: [variant('wounded', null), variant('armoured', 'wounded')], activeVariant: 'armoured' },
    } as never)
    expect(MAX_SPRITE_CHAIN).toBe(MAX_DRAWN_VARIANTS_PER_CHARACTER + 1)
    expect(spriteChain(c)).toEqual(['sprite-armoured', 'sprite-wounded', 'sprite-base', ...Array(MAX_SPRITE_CHAIN - 3).fill(null)])
    expect(spriteChain(enemy('char-6-rat', 'Rat'))[0]).toBe('sprite-char-6-rat')
  })

  it('shows the newest ready link while a variant is still drawn (falls back to the base)', () => {
    const views = [{ status: 'generating' }, { status: 'pending' }, { status: 'ready' }, { status: 'none' }]
    expect(firstReady(views)).toBe(views[2])
    expect(firstReady([{ status: 'ready' }, { status: 'ready' }])).toEqual({ status: 'ready' })
    expect(firstReady([{ status: 'none' }, { status: 'failed' }])).toEqual({ status: 'failed' })
  })
})

describe('crossfade', () => {
  it('keeps the old picture until the new one loaded, fades it in, then drops the old one', () => {
    let s = crossfade(CROSSFADE_IDLE, { type: 'target', url: 'a' })
    expect(s).toEqual({ shown: null, incoming: 'a', fading: false })
    s = crossfade(s, { type: 'loaded', url: 'a' })
    expect(s).toEqual({ shown: 'a', incoming: null, fading: false }) // first picture: no fade
    s = crossfade(s, { type: 'target', url: 'b' })
    expect(s).toEqual({ shown: 'a', incoming: 'b', fading: false })
    s = crossfade(s, { type: 'done', url: 'b' }) // not loaded yet: ignored
    expect(s.shown).toBe('a')
    s = crossfade(s, { type: 'loaded', url: 'b' })
    expect(s).toEqual({ shown: 'a', incoming: 'b', fading: true })
    s = crossfade(s, { type: 'done', url: 'b' })
    expect(s).toEqual({ shown: 'b', incoming: null, fading: false })
  })

  it('reduced motion swaps on load; a stale load or a return to the shown picture cancels', () => {
    const fading = { shown: 'a', incoming: 'b', fading: false }
    expect(crossfade(fading, { type: 'loaded', url: 'b' }, true)).toEqual({ shown: 'b', incoming: null, fading: false })
    expect(crossfade(fading, { type: 'loaded', url: 'c' })).toBe(fading)
    expect(crossfade(fading, { type: 'target', url: 'a' })).toEqual({ shown: 'a', incoming: null, fading: false })
    expect(crossfade(fading, { type: 'target', url: null })).toEqual(CROSSFADE_IDLE)
  })
})
