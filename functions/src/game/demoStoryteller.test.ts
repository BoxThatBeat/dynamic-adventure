import { PRESETS, ROOMS, type World } from '@adventure/shared'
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
    const parsed = parseContext(buildTurnContext({ world, recent: [], input: 'go north', orientation: 'portrait' }))
    expect(parsed.input).toBe('go north')
    expect(parsed.exits).toEqual([
      { id: 'north', explored: false, target: null, locked: false },
      { id: 'east', explored: false, target: null, locked: true },
    ])
    // M11: the main quest's steps and debts.
    expect(parsed.hasPrimary).toBe(true)
    expect(parsed.mainComplete).toBe(false)
    expect(parsed.canPropose).toBe(true)
    expect(parsed.gates).toEqual([
      { main: true, open: true, id: 'g1', type: 'has_item', item: { name: 'Old Map', id: null }, room: null, character: null },
      { main: true, open: true, id: 'g2', type: 'reach_room', item: null, room: { name: 'Mossy Passage', id: null }, character: null },
    ])
    expect(parsed.debts).toEqual([
      { kind: 'item', name: 'Old Map' },
      { kind: 'room', name: 'Mossy Passage' },
    ])
    expect(parsed.hotbar.map((h) => h.cls)).toEqual(['weapon', 'tool', 'consumable'])
    expect(parsed.ground.map((g) => g.name)).toEqual(['Coil of Rope'])
    expect(parsed.characters).toEqual([])
    expect(parsed.hotspots.map((h) => [h.id, h.kind, h.target])).toEqual([
      ['north-path', 'exit', 'north'],
      ['notice-board', 'feature', null],
      ['rusty-lever', 'feature', null],
    ])
    expect(parsed.orientation).toBe('portrait')
    // M13: the places rule and the story debts (nothing owed yet: the debt lines appear once due soon).
    expect(parsed.places).toEqual({ reached: 1, needed: ROOMS.minPerAct[1] })
    expect(parsed.owesTrader).toBe(true)
    expect(parsed.owesFight).toBe(true)
  })

  it('M13: once the quest steps and places are done, "onward" brings the owed trader, then the owed fight', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world: World = demoWorld()
    // Act 1's quest steps and places done (the places rule counts first visits).
    for (const g of world.adventure.objectives[0]!.steps[0]!.gates) g.state = 'done'
    world.adventure.objectives[0]!.steps[0]!.completedTurn = 0
    world.adventure.firstVisits = Array.from({ length: ROOMS.minPerAct[1] }, (_, i) => ({ roomId: `room-${90 + i}-x`, turn: 0, act: 1 as const }))
    const play = async (input: string) => {
      const r = await runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait' })
      world = r.resolution.world
      return r.resolution.outcomes.map((o) => o.name)
    }
    expect(await play('onward')).toEqual(['start_turn', 'spawn_character', 'speak'])
    expect(Object.values(world.characters).find((c) => c.role === 'merchant')).toMatchObject({ name: 'Pedlar Quill' })
    expect(await play('onward')).toEqual(['start_turn', 'spawn_character', 'attack'])
    expect(world.adventure.encounters).toHaveLength(1)
    // In a fight (unless the first blow ended it), pushing on means fighting.
    const next = world.adventure.combat ? await play('finish') : ['start_turn', 'attack']
    expect(next).toEqual(['start_turn', 'attack'])
  })

  it('M13: new rooms have 3-5 hotspots and 2-3 ways out', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world: World = demoWorld()
    const counts: [number, number][] = []
    for (let i = 0; i < 6; i++) {
      const r = await runStoryTurn(mock, { world, input: 'go onward', recent: [], orientation: 'portrait' })
      world = r.resolution.world
      if (i === 0) world = (await runStoryTurn(mock, { world, input: 'go north', recent: [], orientation: 'portrait' })).resolution.world
      const room = world.rooms[world.adventure.currentRoomId]!
      counts.push([room.hotspots.length, room.exits.filter((e) => e.targetRoomId === null || e.id !== room.exits[0]!.id).length])
    }
    for (const [hotspots] of counts) expect(hotspots).toBeGreaterThanOrEqual(3)
    expect(Math.max(...counts.map(([h]) => h))).toBe(5)
    const rooms = Object.values(world.rooms).filter((r) => r.id !== world.adventure.firstVisits[0]!.roomId)
    for (const r of rooms) expect(r.exits.length).toBeGreaterThanOrEqual(2)
    for (const r of rooms) expect(r.exits.length).toBeLessThanOrEqual(3) // the way back included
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
    // M10: the demo narrates in story words like the real narrator is told to ("appears", not "appears (8 HP)").
    expect(talk.narration).toContain('Weary Traveller appears.')
    expect(talk.narration).not.toMatch(/\d|\bHP\b|\bDC\b/)

    const travellerId = Object.keys(world.characters)[0]!
    expect(world.characters[travellerId]!.notes).toHaveLength(1)

    // Leaving the traveller folds the encounter notes into their memory (one cheap call).
    const take = await play('go back')
    expect(take.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'move', 'update_character_memory'])
    expect(take.memoryCalls).toBe(1)
    expect(mock.calls.text.filter((r) => r.tag === 'memory').at(-1)?.model).toBe('gemini-3.5-flash-lite')
    expect(world.characters[travellerId]).toMatchObject({ notes: [] })
    expect(world.characters[travellerId]!.memory).toMatch(/They said "Well met, traveller/)
    const grab = await play('take the rope')
    expect(grab.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'give_item'])
    expect(world.adventure.player.hotbar.some((it) => it?.name === 'Coil of Rope')).toBe(true)

    const fight = await play('attack')
    expect(fight.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'spawn_character', 'attack'])
    expect(world.adventure.turn).toBe(5)
  })

  it('answers replies with memory, shifts trust, handles taps and several speakers', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world: World = demoWorld()
    const play = async (input: string, via: Parameters<typeof runStoryTurn>[1]['via'] = null) => {
      const r = await runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait', via })
      world = r.resolution.world
      return r
    }
    // Hotspot tap on a feature: a skill check about it.
    const spot = world.rooms[world.adventure.currentRoomId]!.hotspots.find((h) => h.kind === 'feature')!
    const tapped = await play(`I examine the ${spot.label}`, { kind: 'hotspot', hotspotId: spot.id })
    expect(tapped.via).toMatchObject({ kind: 'hotspot', hotspot: { id: spot.id } })
    expect(tapped.resolution.events.find((e) => e.type === 'skill_check')).toMatchObject({ intent: `examine the ${spot.label}` })

    await play('hello')
    await play('trade')
    const [traveller, pedlar] = Object.values(world.characters)
    expect(pedlar).toMatchObject({ role: 'merchant' })
    const greet = await play('hello everyone')
    expect(greet.resolution.events.filter((e) => e.type === 'character_spoke').map((e) => e.type === 'character_spoke' && e.characterId)).toEqual([traveller!.id, pedlar!.id])

    const kind = await play('thank you, friend', { kind: 'reply', characterId: pedlar!.id })
    const trust = kind.resolution.events.find((e) => e.type === 'trust_changed')!
    expect(trust).toMatchObject({ characterId: pedlar!.id, before: 0, after: 10 })
    expect(trust.summary).toBe('Pedlar Quill warms to you a lot (the player was kind).')
    const rude = await play('you fool', { kind: 'reply', characterId: traveller!.id })
    expect(rude.resolution.events.find((e) => e.type === 'trust_changed')).toMatchObject({ characterId: traveller!.id })
    expect(world.characters[traveller!.id]!.trust).toBeLessThan(traveller!.trust)

    const look = await play(`I take a closer look at ${traveller!.name}`, { kind: 'examine', characterId: traveller!.id })
    expect(look.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'skill_check', 'speak'])
  })

  it('M11: works on the main quest, gives a side quest, finds what it needs and hands it over', async () => {
    const mock = new MockGemini().setTextHandler(demoTextHandler)
    let world: World = demoWorld()
    const play = async (input: string) => {
      const r = await runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait' })
      world = r.resolution.world
      return r
    }
    const changes = (r: Awaited<ReturnType<typeof play>>) => r.resolution.events.flatMap((e) => (e.type === 'objective_updated' ? [`${e.objectiveId} ${e.change}`] : []))
    const primary = () => world.adventure.objectives.find((o) => o.kind === 'primary')!

    // "onward" while the act may not move on works on the open steps: the map, then the passage.
    const map = await play('onward')
    expect(map.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'give_item'])
    expect(changes(map)).toEqual(['obj-1 progress'])
    const passage = await play('onward')
    expect(passage.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'create_room', 'move'])
    expect(changes(passage)).toEqual(['obj-1 progress', 'obj-1 milestone'])
    expect(primary().steps[0]!.completedTurn).toBe(2)
    // M13: no quest step open, so the places the act still needs: somewhere new.
    expect((await play('onward')).resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'create_room', 'move'])
    // Narration never reads out the objective bookkeeping.
    expect(map.narration).not.toMatch(/Quest step/)

    // A side quest from the traveller.
    await play('hello')
    const job = await play('do you have any work for me?')
    expect(job.resolution.outcomes.map((o) => [o.name, o.status])).toEqual([
      ['start_turn', 'accepted'],
      ['propose_objective', 'accepted'],
      ['speak', 'accepted'],
    ])
    const side = world.adventure.objectives.find((o) => o.kind === 'secondary')!
    expect(side).toMatchObject({ title: 'The Lost Satchel', status: 'active', reward: { gold: 5 } })
    // Asking again does not stack a second one.
    expect((await play('any job going?')).resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'speak'])

    // Searching finds what the quest needs; handing it over completes it and pays the reward.
    let found = false
    for (let i = 0; i < 6 && !found; i++) {
      await play('search the area')
      found = world.adventure.player.hotbar.some((it) => it?.name === 'Lost Satchel')
    }
    expect(found).toBe(true)
    const gold = world.adventure.player.gold
    const give = await play('give the satchel to the traveller')
    expect(changes(give)).toEqual([`${side.id} progress`, `${side.id} completed`])
    expect(world.adventure.player.gold).toBe(gold + 5)
    expect(world.adventure.objectives.find((o) => o.id === side.id)!.status).toBe('completed')
  })
})
