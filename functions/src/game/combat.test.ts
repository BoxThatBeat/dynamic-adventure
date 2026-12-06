import { MAX_DRAWN_SCARS_PER_ROOM, PLAYER_ID, applyPlayerAction, type World } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { MockGemini } from '../gemini'
import { buildTurnContext } from './context'
import { demoTextHandler, parseContext } from './demoStoryteller'
import { isPlayerCombatAction, runStoryTurn } from './pipeline'
import { orchestratorSystemPrompt } from './prompts'

/** M6: combat through story turns, the combat-pass rule, scar/variant context, demo storyteller. */

function demo() {
  const mock = new MockGemini().setTextHandler(demoTextHandler)
  let world: World = demoWorld()
  const play = async (input: string) => {
    const r = await runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait' })
    world = r.resolution.world
    return r
  }
  return { mock, play, get world() {
    return world
  }, set world(w: World) {
    world = w
  } }
}

describe('combat in story turns (M6)', () => {
  it('a turn during a fight without a combat call passes the turn: the enemies act', async () => {
    const d = demo()
    await d.play('challenge the champion') // spawn + ambush
    expect(d.world.adventure.combat).not.toBeNull()
    const hp = d.world.adventure.player.stats.hp
    const mock = new MockGemini()
    mock.queueText(MockGemini.textReply(''), MockGemini.textReply('You hesitate.'))
    const r = await runStoryTurn(mock, { world: d.world, input: 'I admire his scars', recent: [], orientation: 'portrait' })
    const types = r.resolution.events.map((e) => e.type)
    expect(types).toContain('combat_passed')
    const attacks = r.resolution.events.filter((e) => e.type === 'attack')
    expect(attacks.length).toBeGreaterThan(0)
    expect(attacks.every((a) => a.type === 'attack' && a.targetId === PLAYER_ID)).toBe(true)
    expect(r.resolution.world.adventure.player.stats.hp).toBeLessThanOrEqual(hp)
    // the narrator was told about it
    const narr = mock.calls.text.at(-1)!
    expect(JSON.stringify(narr.messages)).toContain('hesitates')
  })

  it('a typed combat action is not followed by a pass', async () => {
    const d = demo()
    await d.play('challenge the champion')
    const r = await d.play('I raise my guard and defend')
    const types = r.resolution.events.map((e) => e.type)
    expect(types).toContain('defended')
    expect(types).not.toContain('combat_passed')
    expect(r.resolution.events.filter(isPlayerCombatAction)).toHaveLength(1)
  })

  it('the demo storyteller can start, fight and win a fight; loot drops', async () => {
    const d = demo()
    const opened = await d.play('attack')
    expect(opened.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'spawn_character', 'attack'])
    const lurker = Object.values(d.world.characters)[0]!
    for (let i = 0; i < 40 && d.world.adventure.combat; i++) {
      const sword = d.world.adventure.player.hotbar.find((it) => it?.class === 'weapon')!
      const r = applyPlayerAction(d.world, { kind: 'combat_attack', targetId: lurker.id, itemId: sword.id }, { orientation: 'portrait' })
      expect(r.rejections).toHaveLength(0)
      d.world = r.world
    }
    expect(d.world.adventure.combat).toBeNull()
    expect(d.world.characters[lurker.id]!.status).toBe('defeated')
  })

  it('parley: a persuasion check, then make_peace only when it succeeds', async () => {
    const results: { success: boolean; peace: boolean; truce: boolean }[] = []
    for (let seed = 0; seed < 12; seed++) {
      const d = demo()
      d.world = demoWorld('fantasy', `parley-${seed}`)
      await d.play('challenge the champion')
      if (!d.world.adventure.combat) continue
      const r = await d.play('parley with him')
      const check = r.resolution.events.find((e) => e.type === 'skill_check')
      results.push({
        success: check?.type === 'skill_check' && check.success,
        peace: r.resolution.outcomes.some((o) => o.name === 'make_peace' && o.status !== 'rejected'),
        truce: r.resolution.events.some((e) => e.type === 'combat_ended' && e.outcome === 'truce') && !d.world.adventure.combat,
      })
    }
    // peace and a truce happen exactly when the dice said so; both cases occur across seeds
    expect(results.every((x) => x.peace === x.success && x.truce === x.success)).toBe(true)
    expect(results.some((x) => x.success)).toBe(true)
    expect(results.some((x) => !x.success)).toBe(true)
  })

  it('appearance changes and distinct scars from the demo storyteller', async () => {
    const d = demo()
    await d.play('hello') // a traveller appears
    const armour = await d.play('give the traveller some armour')
    const altered = armour.resolution.events.find((e) => e.type === 'appearance_altered')
    expect(altered).toMatchObject({ variantKey: 'armoured', drawn: true })
    expect(armour.resolution.events.some((e) => e.type === 'image_requested' && e.request.kind === 'sprite_variant')).toBe(true)
    const unmask = await d.play('unmask them')
    expect(unmask.resolution.events.find((e) => e.type === 'appearance_altered')).toMatchObject({ variantKey: 'base', drawn: false })

    const descriptions: string[] = []
    for (const input of ['burn it', 'burn it again', 'smash the wall', 'flood the place']) {
      const r = await d.play(input)
      const scar = r.resolution.events.find((e) => e.type === 'room_scarred')
      expect(scar).toBeDefined()
      descriptions.push(scar!.type === 'room_scarred' ? scar!.description : '')
    }
    expect(new Set(descriptions).size).toBe(4)
    const room = d.world.rooms[d.world.adventure.currentRoomId]!
    expect(room.background.scars.map((s) => s.drawn)).toEqual(Array.from({ length: 4 }, (_, i) => i < MAX_DRAWN_SCARS_PER_ROOM))
  })
})

describe('context and prompt (M6)', () => {
  it('shows picture edits left, every recorded change, appearance and the combat rule', async () => {
    const d = demo()
    await d.play('hello')
    await d.play('give them armour')
    await d.play('burn it')
    await d.play('challenge the champion')
    const text = buildTurnContext({ world: d.world, recent: [], input: 'hm', orientation: 'portrait' })
    expect(text).toMatch(/^Lasting changes: The walls are scorched black by fire$/m)
    expect(text).toMatch(new RegExp(`^Room picture edits left \\(scar_room\\): ${MAX_DRAWN_SCARS_PER_ROOM - 1}$`, 'm'))
    expect(text).toMatch(/looks: armoured \(now wears a dented steel breastplate, shown now\)/)
    expect(text).toMatch(/appearance picture edits left: 2/)
    expect(text).toMatch(/## Combat in progress\nRound \d+\. Order: .*Enemies: char-\S+ "Pit Champion" HP \d+\/12/)
    expect(text).toMatch(/This input is their one combat action/)
    expect(parseContext(text)).toMatchObject({ inCombat: true, scars: ['The walls are scorched black by fire'] })
  })

  it('the orchestrator prompt starts fights explicitly and reserves scars for permanent changes', () => {
    const p = orchestratorSystemPrompt('fantasy')
    expect(p).toMatch(/A fight starts only with attack/)
    expect(p).toMatch(/Spawning a hostile character does not start a fight/)
    expect(p).toMatch(/act-1 foe has maxHp 5-9/)
    expect(p).toMatch(/scar_room only for big, permanent, visible changes/)
    expect(p).toMatch(/Never decide hits, damage, deaths or escapes yourself/)
  })
})
