import { applyToolCalls, startTurn, type TurnRecord } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { HAPPENED_HEADER, buildNarratorContext, buildTurnContext, fallbackNarration, narratableEvents } from './context'

const recent: TurnRecord[] = [
  {
    n: 0,
    storyTurn: 0,
    input: { kind: 'system', text: 'New adventure', ref: null, to: null, item: null },
    orientation: 'portrait',
    narration: 'You stand at the gate.',
    events: [],
    rolls: [],
    outcomes: [],
    act: 1,
    tension: 10,
    createdAtMs: 1,
  },
]

describe('turn context builder', () => {
  it('shows story, pacing, budgets, player, room with ids, and fenced input', () => {
    const world = demoWorld()
    const ctx = buildTurnContext({ world, recent, input: 'go north' })
    const room = world.rooms[world.adventure.currentRoomId]!
    expect(ctx).toContain('## Story')
    expect(ctx).toContain('Act 1 of 3')
    expect(ctx).toContain(`Act goal: ${world.adventure.outline.acts[0]!.goal}`)
    expect(ctx).toMatch(/Guidance: Act 1, set-up/)
    expect(ctx).toMatch(/advance_act: not yet \(act 1 needs at least 7 turns/)
    expect(ctx).toMatch(/Characters: max HP 12/)
    expect(ctx).toContain(`${room.id} "${room.name}"`)
    expect(ctx).toContain('- exit "north": A path leading north → unexplored')
    expect(ctx).toMatch(/- exit "east": .* \(locked, key key-room-1-/)
    expect(ctx).toMatch(/- slot 1: item-\d+-old-hatchet "Old Hatchet" — weapon; tags blunt,metal; damage 1d6; attack \+1/)
    expect(ctx).toMatch(/On the ground:\n- item-\d+-coil-of-rope "Coil of Rope"/)
    expect(ctx).toContain('- nobody')
    expect(ctx).toContain('- [turn 0] opening → You stand at the gate.')
    expect(ctx.trimEnd().endsWith('<player_input>\ngo north\n</player_input>')).toBe(true)
  })

  it('lists present characters with trust effects, combat, known places and start-of-turn notes', () => {
    let world = demoWorld()
    const r1 = applyToolCalls(
      world,
      [
        {
          name: 'spawn_character',
          args: {
            name: 'Grim Guard',
            description: 'A guard.',
            spritePrompt: 'guard',
            role: 'enemy',
            hostile: true,
            species: 'human',
            personality: 'stern',
            goal: 'keep the gate',
            stats: { maxHp: 8, might: 1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
          },
        },
      ],
      { orientation: 'portrait' },
    )
    world = r1.world
    const guard = Object.values(world.characters)[0]!
    world = applyToolCalls(world, [{ name: 'attack', args: { attackerId: 'player', targetId: guard.id } }], { orientation: 'portrait' }).world
    const started = startTurn(world, { orientation: 'portrait' })
    const ctx = buildTurnContext({ world: started.world, recent: [], startEvents: started.events, input: 'hit him' })
    expect(ctx).toMatch(new RegExp(`- ${guard.id} "Grim Guard": enemy, HOSTILE, HP \\d+/8`))
    expect(ctx).toMatch(/trust -?\d+ \(hostile\); tone: cold and threatening[^\n]*help: refuses/)
    expect(started.world.adventure.combat).not.toBeNull()
    expect(ctx).toContain('## Combat in progress')
    expect(ctx).not.toContain('Turn 1 (act 1)') // turn_started is not repeated as a note
  })

  it('narrator context lists resolved summaries only (no image bookkeeping) and refusals', () => {
    const world = demoWorld()
    const res = applyToolCalls(world, [{ name: 'scar_room', args: { description: 'scorched wall', editPrompt: 'add scorch' } }], { orientation: 'portrait' })
    expect(res.events.some((e) => e.type === 'image_requested')).toBe(true)
    const ctx = buildNarratorContext({ world: res.world, input: 'burn it', events: res.events, refusals: ['the east door is locked'] })
    expect(ctx).not.toMatch(/Edit|Paint|Draw/)
    expect(ctx).toContain(`${HAPPENED_HEADER}\n- `)
    expect(HAPPENED_HEADER).toMatch(/for your eyes only: convey in fiction, never quote/)
    expect(ctx).toContain('Attempts the rules refused (describe in-story):\n- the east door is locked')
    expect(narratableEvents(res.events).every((e) => e.type !== 'image_requested')).toBe(true)
    expect(fallbackNarration([], [])).toBe('Nothing much happens.')
    expect(fallbackNarration([], ['locked'])).toContain("That didn't work: locked.")
  })

  it('narrator context leaves out the automatic per-turn tension rise', () => {
    const started = startTurn(demoWorld(), { orientation: 'portrait' })
    expect(started.events.some((e) => e.type === 'tension_changed')).toBe(true)
    const ctx = buildNarratorContext({ world: started.world, input: 'wait', events: started.events, refusals: [] })
    expect(ctx).not.toMatch(/time passes|Tension/)
    expect(ctx).toContain('- Nothing changed.')
  })
})
