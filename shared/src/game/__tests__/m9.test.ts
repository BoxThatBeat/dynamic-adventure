import { describe, expect, it } from 'vitest'
import { applyToolCalls, currentRoom, imageRequestsOf, type DrawOptions } from '../index'
import { eventOf, newWorld, spawn } from './fixtures'

const opts = (draw: Partial<DrawOptions>) => ({ orientation: 'landscape' as const, draw: { wounded: true, scenes: true, appearance: true, ...draw } })
const scar = { name: 'scar_room', args: { description: 'scorched walls', editPrompt: 'add scorch marks' } }

describe('optional picture edits switched off by the player (M9)', () => {
  it('scene edits off: the scar is recorded as text, no image is requested', () => {
    const r = applyToolCalls(newWorld(), [scar], opts({ scenes: false }))
    expect(r.outcomes[0]!.status).toBe('clamped')
    expect(r.outcomes[0]!.clamps[0]).toMatchObject({ field: 'drawn', applied: false })
    expect(r.outcomes[0]!.clamps[0]!.reason).toContain('switched room picture edits off')
    expect(eventOf(r.events, 'room_scarred')).toMatchObject({ drawn: false, description: 'scorched walls' })
    expect(imageRequestsOf(r.events)).toHaveLength(0)
    expect(currentRoom(r.world).background.scars).toHaveLength(1)
    expect(currentRoom(r.world).background.variants.landscape!.scars).toHaveLength(0)
  })

  it('scene edits on (default): one edit per generated orientation', () => {
    const r = applyToolCalls(newWorld(), [scar], { orientation: 'landscape' })
    expect(imageRequestsOf(r.events)).toHaveLength(1)
  })

  it('appearance edits off: the change is kept as text, the sprite stays', () => {
    const { world, id } = spawn(newWorld())
    const r = applyToolCalls(world, [{ name: 'alter_character_appearance', args: { characterId: id, variantKey: 'armoured', description: 'now wears plate', editPrompt: 'add plate armour' } }], opts({ appearance: false }))
    expect(eventOf(r.events, 'appearance_altered')).toMatchObject({ drawn: false })
    expect(imageRequestsOf(r.events)).toHaveLength(0)
    expect(r.world.characters[id]!.sprite.activeVariant).toBeNull()
    expect(r.world.characters[id]!.sprite.variants[0]).toMatchObject({ key: 'armoured', drawn: false })
  })

  it('wounded sprites off: no automatic variant at half health; on: one edit', () => {
    const { world, id } = spawn(newWorld(), { stats: { maxHp: 12, might: 0, agility: -2, wits: 0, armor: 0, damage: { count: 1, sides: 2 } } })
    const hit = { name: 'damage', args: { targetId: id, amount: 4, cause: 'a falling beam' } }
    const off = applyToolCalls(world, [hit, hit], opts({ wounded: false }))
    expect(off.world.characters[id]!.stats.hp).toBeLessThanOrEqual(6)
    expect(off.world.characters[id]!.sprite.variants).toHaveLength(0)
    expect(imageRequestsOf(off.events)).toHaveLength(0)
    const on = applyToolCalls(world, [hit, hit], { orientation: 'landscape' })
    expect(imageRequestsOf(on.events).map((q) => q.kind)).toEqual(['sprite_variant'])
  })
})
