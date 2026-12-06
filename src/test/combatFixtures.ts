import type { Character, CombatState, DiceRoll, EventOf, Item } from '@adventure/shared'

/** Fight fixtures for M6 component tests (shapes match the shared schemas; no engine). */

export function enemy(id: string, name: string, over: Partial<Character> = {}): Character {
  return {
    id,
    name,
    description: '',
    role: 'enemy',
    attributes: { species: 'ghoul', personality: '', goal: '' },
    trust: -60,
    hostile: true,
    status: 'active',
    roomId: 'room-1-square',
    slotId: null,
    stats: { maxHp: 8, hp: 8, might: 1, agility: 1, wits: 0, armor: 0, damage: { count: 1, sides: 4, bonus: 0 } },
    inventory: [],
    memory: '',
    notes: [],
    voice: null,
    themeSongUrl: null,
    themeId: null,
    sprite: { prompt: name, assetId: `sprite-${id}`, variants: [], activeVariant: null },
    ...over,
  } as unknown as Character
}

export function item(id: string, name: string, attrs: Partial<Item['attributes']> = {}, cls: Item['class'] = 'weapon'): Item {
  return {
    id,
    name,
    description: '',
    class: cls,
    tags: [],
    attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 1, keyId: null, ...attrs },
    sprite: { prompt: name, assetId: null },
    origin: 'start',
    createdTurn: 0,
    clamped: false,
  } as unknown as Item
}

export const sword = item('item-1-sword', 'Short Sword', { damage: { count: 1, sides: 6, bonus: 1 }, attackBonus: 1 })
export const dagger = item('item-2-dagger', 'Dagger', { damage: { count: 1, sides: 4, bonus: 0 } })
export const potion = item('item-3-potion', 'Healing Draught', { heal: 6 }, 'consumable')
export const tonic = item('item-4-tonic', 'Herb Tonic', { heal: 3 }, 'consumable')
export const torch = item('item-5-torch', 'Torch', {}, 'tool')

export function combatState(enemyIds: string[], over: Partial<CombatState> = {}): CombatState {
  return {
    roomId: 'room-1-square',
    round: 1,
    order: [{ id: 'player', initiative: 15 }, ...enemyIds.map((id, i) => ({ id, initiative: 10 - i }))],
    turnIndex: 0,
    enemyIds,
    playerDefending: false,
    startedTurn: 3,
    ...over,
  } as unknown as CombatState
}

function roll(over: Partial<DiceRoll>): DiceRoll {
  return { purpose: 'attack', actorId: 'player', label: '', notation: '1d20', dice: [10], sides: 20, modifier: 0, total: 10, target: null, success: null, critical: null, ...over }
}

/** An attack by the player on `targetId` (hit / miss / crit). */
export function attackEvent(kind: 'hit' | 'miss' | 'crit', over: Partial<EventOf<'attack'>> = {}): EventOf<'attack'> {
  const face = kind === 'crit' ? 20 : kind === 'hit' ? 14 : 3
  const damage = kind === 'miss' ? 0 : kind === 'crit' ? 9 : 5
  return {
    type: 'attack',
    summary: '',
    attackerId: 'player',
    targetId: 'char-5-ghoul',
    weapon: 'Short Sword',
    itemId: 'item-1-sword',
    roll: roll({ dice: [face], modifier: 2, total: face + 2, target: 12, success: kind !== 'miss', critical: kind === 'crit' ? 'success' : null }),
    modifiers: [
      { source: 'might', value: 1 },
      { source: 'Short Sword', value: 1 },
    ],
    defense: 12,
    hit: kind !== 'miss',
    critical: kind === 'crit',
    damage,
    damageRoll: kind === 'miss' ? null : roll({ purpose: 'damage', notation: kind === 'crit' ? '2d6+1' : '1d6+1', dice: kind === 'crit' ? [4, 4] : [4], sides: 6, modifier: 1, total: damage }),
    targetHpAfter: 8 - damage,
    ...over,
  } as EventOf<'attack'>
}
