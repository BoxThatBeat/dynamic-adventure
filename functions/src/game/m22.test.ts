import { applyPlayerAction, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { describeAction } from '../callables/turns'
import { MockGemini } from '../gemini'
import { TRADER_JSON_SCHEMA, parseTraderReply } from './cast'
import { buildNarratorContext, buildTurnContext } from './context'
import { RECIPE_JSON_SCHEMA, craftSystemPrompt, parseRecipeReply } from './crafting'
import { demoTextHandler } from './demoStoryteller'
import { runStoryTurn } from './pipeline'
import { WEAR_RULE, orchestratorSystemPrompt } from './prompts'

/**
 * M22 on the server: the storyteller, the cast call (trader stock) and crafting can make wearables
 * (slot and bonuses in their flat schemas and prompts); the storyteller sees what the player wears
 * but cannot dress or undress them; putting on and taking off is a code action with its own log line.
 */

const turn = (mock: MockGemini, world: World, input: string) => runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait', via: null })

function demo(): MockGemini {
  const mock = new MockGemini()
  mock.setTextHandler(demoTextHandler)
  return mock
}

async function dressed(): Promise<World> {
  const r = await turn(demo(), demoWorld(), 'I open the old wardrobe for clothes')
  const world = r.resolution.world
  const cap = world.adventure.player.hotbar.find((it) => it?.name === 'Leather Cap')!
  return applyPlayerAction(world, { kind: 'equip', itemId: cap.id }, { orientation: 'portrait' }).world
}

describe('wearables from the storyteller, the cast call and crafting (M22)', () => {
  it('the prompts explain wearables and that only the player puts them on or takes them off', () => {
    for (const prompt of [orchestratorSystemPrompt('fantasy'), orchestratorSystemPrompt('noir', 'legacy')]) expect(prompt).toContain(WEAR_RULE)
    expect(WEAR_RULE).toMatch(/head, chest .*hands.*fingers.*legs.*feet/s)
    expect(WEAR_RULE).toContain('you never dress or undress the player')
    expect(craftSystemPrompt('fantasy')).toMatch(/armor, clothing or accessory, with slot/)
  })

  it('the demo storyteller hands out wearables, each with a slot and bonuses inside the act-1 budget', async () => {
    const r = await turn(demo(), demoWorld(), 'I search the wardrobe for clothes')
    const worn = r.resolution.world.adventure.player.hotbar.filter((it) => it?.wear)
    expect(worn.map((it) => [it!.name, it!.wear!.slot])).toEqual([
      ['Leather Cap', 'head'],
      ['Felt Hat', 'head'],
      ['Copper Ring', 'fingers'],
    ])
    expect(worn.find((it) => it!.name === 'Copper Ring')!.wear).toMatchObject({ maxHp: 2 })
  })

  it('the trader schema is flat and carries the slot; a worn ware keeps it (a missing one is assigned)', () => {
    const json = JSON.stringify(TRADER_JSON_SCHEMA)
    expect(json).not.toMatch(/anyOf|oneOf|allOf/)
    expect(json).toContain('"slot"')
    const reply = (ware: Record<string, unknown>) =>
      JSON.stringify({ name: 'Mira Thimble', description: 'A tailor.', spritePrompt: 'a tailor', species: 'human', personality: 'neat', goal: 'sell', voiceStyle: 'soft', wares: [ware] })
    const withSlot = parseTraderReply(reply({ name: 'Silk Gloves', description: 'Fine.', class: 'clothing', tags: ['cloth'], spritePrompt: 'gloves', price: 5, slot: 'hands', agilityBonus: 1 }), demoWorld())
    expect(withSlot).toMatchObject({ ok: true, value: { inventory: [{ class: 'clothing', slot: 'hands', agilityBonus: 1 }] } })
    // A non-wearable ware never carries wear fields to the engine.
    const knife = parseTraderReply(reply({ name: 'Knife', description: 'Sharp.', class: 'weapon', tags: ['sharp'], spritePrompt: 'knife', price: 5, slot: 'hands', armor: 2 }), demoWorld())
    expect(knife.ok && knife.value.inventory?.[0]).not.toHaveProperty('slot')
  })

  it('a crafted result may be a wearable (the recipe schema is the flat item proposal)', () => {
    expect(JSON.stringify(RECIPE_JSON_SCHEMA)).toContain('"maxHpBonus"')
    const parsed = parseRecipeReply(JSON.stringify({ combinable: true, reason: 'Stitched.', result: { name: 'Rope Belt', description: 'x', class: 'accessory', tags: ['rope'], spritePrompt: 'belt', slot: 'legs', mightBonus: 1 } }))
    expect(parsed).toMatchObject({ ok: true, value: { result: { class: 'accessory', slot: 'legs', mightBonus: 1 } } })
  })
})

describe('the storyteller sees what is worn (M22)', () => {
  it('lists worn items with their slot and bonus, and the numbers with them', async () => {
    const world = await dressed()
    const ctx = buildTurnContext({ world, recent: [], input: 'look around' })
    expect(ctx).toContain('Worn (only the player puts these on or takes them off; you cannot take, break or move them):')
    expect(ctx).toMatch(/^- head: item-\S+ "Leather Cap" — armor; tags cloth; value 5; worn on head \(armour \+1\)/m)
    expect(ctx).toMatch(/armour 1, gold .*\(Worn things add: armour \+1\.\)/)
    expect(ctx).toContain('Wearables (armor, clothing, accessory; one slot each): armour ≤1')
    // The worn cap is not in the hotbar list.
    expect(ctx).not.toMatch(/^- slot \d+: item-\S+ "Leather Cap"/m)
    expect(buildNarratorContext({ world, input: 'look', events: [], refusals: [] })).toContain('The player wears: Leather Cap.')
  })

  it('says nothing is worn on a fresh adventure', () => {
    expect(buildTurnContext({ world: demoWorld(), recent: [], input: 'look' })).toContain('Worn: nothing')
  })

  it('the storyteller cannot take a worn item: the call is refused, the item stays worn', async () => {
    const world = await dressed()
    const cap = world.adventure.player.equipment!.head!
    const thief = new MockGemini()
    thief.queueText(MockGemini.toolCalls([{ name: 'take_item', args: { itemId: cap.id, reason: 'snatched' } }]))
    thief.queueText(MockGemini.textReply(''))
    thief.queueText(MockGemini.textReply('A hand grabs at your cap and misses.'))
    const r = await turn(thief, world, 'I wait')
    expect(r.resolution.rejections.map((o) => o.reason)).toEqual([expect.stringMatching(/is worn; only the player can take it off/)])
    expect(r.resolution.world.adventure.player.equipment?.head?.id).toBe(cap.id)
  })
})

describe('the log line of a wear action (M22)', () => {
  it('names the item put on or taken off', async () => {
    const world = await dressed()
    expect(describeAction({ kind: 'unequip', slot: 'head' }, world)).toBe('Take off Leather Cap')
    const hat = world.adventure.player.hotbar.find((it) => it?.name === 'Felt Hat')!
    expect(describeAction({ kind: 'equip', itemId: hat.id }, world)).toBe('Put on Felt Hat')
  })
})
