import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { MockGemini } from '../gemini'
import { TRADE_NUDGE, demoTextHandler } from './demoStoryteller'
import { runStoryTurn } from './pipeline'
import { TRADE_RULE, orchestratorSystemPrompt } from './prompts'

/**
 * M21 on the server: the storyteller no longer sells or buys. Its prompt says the game trades in its
 * own panel; a typed "buy …" is an ordinary story turn in which the trader points at the wares, and
 * a storyteller that still tries to sell (a price) or hand over a ware is refused by the engine.
 */

const turn = (mock: MockGemini, world: Parameters<typeof runStoryTurn>[1]['world'], input: string) => runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait', via: null })

describe('trading is the game’s, not the storyteller’s (M21)', () => {
  it('tells the storyteller so, in both prompt profiles, and no longer explains prices or payments', () => {
    for (const prompt of [orchestratorSystemPrompt('fantasy'), orchestratorSystemPrompt('noir', 'legacy')]) {
      expect(prompt).toContain('The game handles all buying and selling itself')
      expect(prompt).toContain('never narrate a sale or a purchase as done')
      expect(prompt).not.toMatch(/give_item\.price|as price|fair payment/)
    }
    expect(TRADE_RULE).toContain('Gifts, loot and quest rewards are still yours to give')
  })

  it('a typed "I buy the lamp oil" is a story turn: the trader points at the wares, no gold or goods move', async () => {
    const mock = new MockGemini()
    mock.setTextHandler(demoTextHandler)
    const met = await turn(mock, demoWorld(), 'trade')
    const pedlar = Object.values(met.resolution.world.characters).find((c) => c.role === 'merchant')!
    expect(pedlar.inventory.map((it) => it.name)).toContain('Lamp Oil')
    const world = met.resolution.world
    const r = await turn(mock, world, 'I buy the lamp oil')
    const after = r.resolution.world
    expect(after.adventure.player.gold).toBe(world.adventure.player.gold)
    expect(after.adventure.player.hotbar).toEqual(world.adventure.player.hotbar)
    expect(after.characters[pedlar.id]!.inventory).toEqual(pedlar.inventory)
    expect(r.resolution.events.find((e) => e.type === 'character_spoke')).toMatchObject({ characterId: pedlar.id, line: TRADE_NUDGE })
    expect(r.resolution.events.some((e) => e.type === 'item_received' || e.type === 'player_changed')).toBe(false)
  })

  it('a storyteller that still sells is refused: no free ware, no gold, and it is told why', async () => {
    const mock = new MockGemini()
    mock.setTextHandler(demoTextHandler)
    const world = (await turn(mock, demoWorld(), 'trade')).resolution.world
    const pedlar = Object.values(world.characters).find((c) => c.role === 'merchant')!
    const oil = pedlar.inventory[0]!
    const sell = new MockGemini()
    sell.queueText(MockGemini.toolCalls([{ name: 'give_item', args: { itemId: oil.id, fromCharacterId: pedlar.id, price: 6 } }, { name: 'give_item', args: { itemId: oil.id, fromCharacterId: pedlar.id } }]))
    sell.queueText(MockGemini.textReply(''))
    sell.queueText(MockGemini.textReply('The pedlar smiles.'))
    const r = await turn(sell, world, 'I buy the lamp oil')
    expect(r.resolution.rejections.map((o) => o.name)).toEqual(['give_item', 'give_item'])
    expect(r.resolution.rejections.every((o) => /trade panel/.test(o.reason ?? ''))).toBe(true)
    expect(r.resolution.world.adventure.player.gold).toBe(world.adventure.player.gold)
    expect(r.resolution.world.characters[pedlar.id]!.inventory.map((it) => it.id)).toContain(oil.id)
  })
})
