import { PRESETS, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { MockGemini } from '../gemini'
import { buildTurnContext } from './context'
import { demoTextHandler, installDemoStoryteller, parseContext } from './demoStoryteller'
import { SetupReplySchema, generateSetup, runStoryTurn } from './pipeline'

describe('demo storyteller (emulator play)', () => {
  it('produces a valid setup for every preset', async () => {
    const mock = installDemoStoryteller(new MockGemini())
    const titles = new Set<string>()
    for (const p of PRESETS) {
      const { setup } = await generateSetup(mock, p, undefined)
      expect(SetupReplySchema.omit({ opening: true }).parse(setup)).toBeTruthy()
      titles.add(setup.title)
    }
    expect(titles.size).toBe(PRESETS.length) // each preset gets its own setup
  })

  it('parses the context format it depends on', () => {
    const world = demoWorld()
    const parsed = parseContext(buildTurnContext({ world, recent: [], input: 'go north' }))
    expect(parsed.input).toBe('go north')
    expect(parsed.exits).toEqual([
      { id: 'north', explored: false },
      { id: 'east', explored: false },
    ])
    expect(parsed.hotbar.map((h) => h.cls)).toEqual(['weapon', 'tool', 'consumable'])
    expect(parsed.ground.map((g) => g.name)).toEqual(['Coil of Rope'])
    expect(parsed.characters).toEqual([])
  })

  it('plays a short adventure through the real pipeline', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world: World = demoWorld()
    const play = async (input: string) => {
      const r = await runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait' })
      world = r.resolution.world
      return r
    }
    const go = await play('go north')
    expect(go.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'create_room', 'move'])
    expect(world.rooms[world.adventure.currentRoomId]!.name).toBe('Mossy Passage')
    expect(go.narration).toMatch(/goes north to Mossy Passage/)

    const talk = await play('hello there')
    expect(talk.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'spawn_character', 'speak'])

    const take = await play('go back')
    expect(take.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'move'])
    const grab = await play('take the rope')
    expect(grab.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'give_item'])
    expect(world.adventure.player.hotbar.some((it) => it?.name === 'Coil of Rope')).toBe(true)

    const fight = await play('attack')
    expect(fight.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'spawn_character', 'attack'])
    expect(world.adventure.turn).toBe(5)
  })
})
