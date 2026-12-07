import { applyToolCalls, startTurn, type TurnRecord } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { HAPPENED_HEADER, buildNarratorContext, buildTurnContext, fallbackNarration, narratableEvents, objectiveLines } from './context'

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
    expect(ctx).toMatch(/advance_act: not yet \(the main quest's milestone for act 1 is not complete yet \(still open: Find the old map; Reach the mossy passage\)/)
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

  it('M11: the Objectives section lists the milestone, debts, stall and rush steers; old saves get none', () => {
    const world = demoWorld()
    const lines = objectiveLines(world).join('\n')
    expect(lines).toContain('Main quest obj-1 "Relight the great lantern" (active)')
    expect(lines).toContain('Act 1 milestone (needed before advance_act):')
    expect(lines).toContain('- [ ] g1 has_item item:"Old Map"(not in the story yet) — Find the old map')
    expect(lines).toContain('Keep alive: character:"Weary Traveller"(not in the story yet)')
    expect(lines).toMatch(/- DEBT item "Old Map" for obj-1: due by turn 5 \(in 5 turns\)/)
    expect(lines).toContain('propose_objective: allowed')
    // Overdue and stuck.
    world.adventure.turn = 7
    const late = objectiveLines(world).join('\n')
    expect(late).toMatch(/OVERDUE: introduce it now, or the engine places it itself at the start of turn 7/)
    expect(late).toMatch(/STUCK for 7 turns/)
    world.adventure.turn = 4
    expect(objectiveLines(world).join('\n')).toMatch(/^Stuck for 4 turns: offer a clear hint/m)
    // Done early: a complication, not a new step.
    world.adventure.turn = 2
    for (const g of world.adventure.objectives[0]!.steps[0]!.gates) g.state = 'done'
    world.adventure.objectives[0]!.steps[0]!.completedTurn = 2
    expect(objectiveLines(world).join('\n')).toContain('RUSHING:')
    expect(objectiveLines(world).join('\n')).not.toContain('DEBT')
    // An old save: no section at all, and the context still builds.
    world.adventure.objectives = []
    expect(objectiveLines(world)).toEqual([])
    expect(buildTurnContext({ world, recent: [], input: 'look' })).not.toContain('## Objectives')
  })

  it('M11: objective bookkeeping is not narrated, but things the engine placed are', () => {
    const base = { objectiveId: 'obj-1', objectiveKind: 'primary' as const, title: 'Q', gateId: null }
    const events = [
      { type: 'objective_updated' as const, summary: 'Quest step done: Find the old map.', change: 'progress' as const, detail: 'Find the old map', ...base },
      { type: 'objective_updated' as const, summary: 'Old Map lies here in plain sight.', change: 'placed' as const, detail: 'Old Map lies here in plain sight.', ...base },
    ]
    expect(narratableEvents(events).map((e) => e.summary)).toEqual(['Old Map lies here in plain sight.'])
    expect(fallbackNarration(events)).toBe('Old Map lies here in plain sight.')
  })
})
