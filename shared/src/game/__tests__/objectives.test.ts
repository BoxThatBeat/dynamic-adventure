import { describe, expect, it } from 'vitest'
import {
  AdventureSchema,
  DEBT,
  MAX_ACTIVE_SECONDARIES,
  MAX_DEATHS,
  PACING,
  PRIMARY_GATES_PER_ACT,
  RUSH,
  STALL,
  applyPlayerAction,
  applyToolCalls,
  createAdventure,
  getPacing,
  objectiveDebts,
  primaryOf,
  protectedItems,
  stallTurns,
  startTurn,
  toolDeclarations,
  type PrimaryProposal,
  type World,
} from '../index'
import { OPTS, SETUP, apply, eventOf, eventsOf, itemId, ok, patch, spawn, withPlaces } from './fixtures'

const QUEST: PrimaryProposal = {
  title: 'Silence the drowned king',
  description: 'Find the bell tower and its clapper, bring it to the old sexton, then silence the king below.',
  milestones: [
    {
      steps: [
        { type: 'has_item', item: 'Bell Clapper', label: 'Find the bell clapper' },
        { type: 'reach_room', room: 'Bell Tower' },
        { type: 'has_item', item: 'Torch', label: 'Carry a light' },
        { type: 'meet_character', character: 'Fourth Step' },
      ],
    },
    { steps: [{ type: 'deliver_item', item: 'Bell Clapper', character: 'Old Sexton' }] },
    { steps: [{ type: 'defeat_character', character: 'Drowned King' }] },
  ],
  keepAlive: ['Old Sexton'],
}

function questWorld(objective: PrimaryProposal = QUEST): World {
  return createAdventure({ ...SETUP, objective }, {
    ownerUid: 'uid-1',
    preset: 'fantasy',
    premise: '',
    artStyle: 'painterly',
    seed: 'objectives',
    nowMs: 1_700_000_000_000,
    orientation: 'landscape',
  }).world
}

const at = (w: World, fields: Partial<World['adventure']>) => patch(w, (x) => Object.assign(x.adventure, fields))
const primary = (w: World) => primaryOf(w.adventure)!
const CLAPPER = { name: 'Bell Clapper', description: 'Heavy bronze.', class: 'key', tags: ['metal', 'heavy'], spritePrompt: 'bronze clapper' }
const SEXTON = {
  name: 'Old Sexton',
  description: 'Keeper of the bells.',
  spritePrompt: 'old man',
  role: 'npc',
  hostile: false,
  species: 'human',
  personality: 'kind',
  goal: 'ring the bell',
  stats: { maxHp: 6, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } },
}

/** Build the bell tower behind the north exit and walk in. */
function toTower(w: World): World {
  return ok(w, [
    { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Tower', description: 'Tall.', backgroundPrompt: 'tower', exits: [] } },
    { name: 'move', args: { exitId: 'north' } },
  ]).world
}

describe('the primary objective', () => {
  it('is created with the adventure: one milestone per act, capped gates, visible keep-alive', () => {
    const w = questWorld()
    const p = primary(w)
    expect(p).toMatchObject({ id: 'obj-1', kind: 'primary', status: 'active', title: 'Silence the drowned king' })
    expect(p.steps.map((m) => m.act)).toEqual([1, 2, 3])
    expect(p.steps[0]!.gates).toHaveLength(PRIMARY_GATES_PER_ACT)
    expect(p.steps[0]!.gates.map((g) => g.label)).toEqual(['Find the bell clapper', 'Reach Bell Tower', 'Carry a light'])
    expect(p.failConditions).toEqual([{ type: 'character_dies', character: { kind: 'character', name: 'Old Sexton', id: null }, label: 'Keep Old Sexton alive: if they fall, the quest is lost.' }])
    // Nothing exists yet: every ref of act 1 is a debt with a due turn from the pacing budget.
    expect(objectiveDebts(w.adventure).map((d) => [d.ref.name, d.dueTurn, d.placeTurn])).toEqual([
      ['Bell Clapper', DEBT.primaryDueTurns[1], DEBT.primaryDueTurns[1] + DEBT.graceTurns],
      ['Bell Tower', DEBT.primaryDueTurns[1], DEBT.primaryDueTurns[1] + DEBT.graceTurns],
    ])
  })

  it('binds by name, ticks gates from the world only, and gates advance_act on the milestone', () => {
    const turn = PACING.acts[1].minTurns
    let w = withPlaces(at(questWorld(), { turn, tension: 50 }), 5)
    const blocked = apply(w, { name: 'advance_act', args: { reason: 'onward' } })
    expect(blocked.rejections[0]).toMatchObject({ code: 'too_early', reason: expect.stringContaining('Find the bell clapper') })
    expect(getPacing(w.adventure).canAdvanceAct).toBe(false)

    // The item appears under the debt's name: bound and ticked (the storyteller never ticks it).
    const got = ok(w, { name: 'give_item', args: { newItem: CLAPPER } })
    w = got.world
    expect(eventOf(got.events, 'objective_updated')).toMatchObject({ change: 'progress', gateId: 'g1', detail: 'Find the bell clapper' })
    expect(primary(w).steps[0]!.gates[0]).toMatchObject({ state: 'done', item: { id: itemId(w, 'Bell Clapper') } })

    w = toTower(w)
    expect(primary(w).steps[0]!.completedTurn).toBe(turn)
    expect(getPacing(w.adventure).canAdvanceAct).toBe(true)
    const adv = ok(w, { name: 'advance_act', args: { reason: 'the clapper is found' } })
    expect(adv.world.adventure.act).toBe(2)
  })

  it('old saves without objectives parse and are never gated', () => {
    const w = questWorld()
    // An old save also predates M13's pacing profile, fights log and places log.
    const { objectives: _gone, pacingProfile: _p, encounters: _e, firstVisits: _f, ...old } = w.adventure
    const parsed = AdventureSchema.parse(old)
    expect(parsed.pacingProfile).toBe('legacy')
    expect(parsed.objectives).toEqual([])
    const r = apply({ ...w, adventure: { ...parsed, turn: 8, tension: 50 } }, { name: 'advance_act', args: { reason: 'x' } })
    expect(r.rejections).toEqual([])
    const end = apply({ ...w, adventure: { ...parsed, act: 3, turn: 30, actStartedTurn: 20 } }, { name: 'end_adventure', args: { outcome: 'victory', summary: 'Done.' } })
    expect(end.rejections).toEqual([])
  })

  it('a forced act change waives the unfinished steps (never a failure)', () => {
    const w = at(questWorld(), { turn: PACING.acts[1].forceAfterTurns - 1 })
    const r = startTurn(w, OPTS)
    expect(r.world.adventure.act).toBe(2)
    // The torch gate was true from the start but no call ever ticked it before the act was forced.
    expect(primary(r.world).steps[0]!.gates.map((g) => g.state)).toEqual(['waived', 'waived', 'waived'])
    expect(primary(r.world).status).toBe('active')
    expect(eventsOf(r.events, 'objective_updated').map((e) => e.change)).toContain('waived')
  })

  it('victory needs the completed main quest; other endings do not', () => {
    const w = at(questWorld(), { act: 3, turn: PACING.minTotalTurnsToEnd, actStartedTurn: PACING.minTotalTurnsToEnd - PACING.acts[3].minTurns })
    const victory = apply(w, { name: 'end_adventure', args: { outcome: 'victory', summary: 'Won.' } })
    expect(victory.rejections[0]).toMatchObject({ code: 'not_allowed', reason: expect.stringContaining('main quest') })
    expect(apply(w, { name: 'end_adventure', args: { outcome: 'bittersweet', summary: 'Partly.' } }).rejections).toEqual([])

    // Act 3's milestone: defeat the drowned king (placed as a foe), then victory is allowed.
    const done = patch(w, (x) => {
      const p = primaryOf(x.adventure)!
      for (const m of p.steps.slice(0, 2)) m.completedTurn = 1
    })
    const king = spawn(done, { name: 'Drowned King', stats: { ...SEXTON.stats, maxHp: 1 } })
    let cur = king.world
    for (let i = 0; i < 40 && primary(cur).status === 'active'; i++) cur = apply(cur, { name: 'attack', args: { attackerId: 'player', targetId: king.id } }).world
    expect(primary(cur).status).toBe('completed')
    expect(apply(cur, { name: 'end_adventure', args: { outcome: 'victory', summary: 'Won.' } }).rejections).toEqual([])
  })
})

describe('debts', () => {
  it('the engine places overdue things itself: an item on the ground, then a place behind a way out', () => {
    const w = at(questWorld(), { turn: DEBT.primaryDueTurns[1] + DEBT.graceTurns - 1 })
    const r = startTurn(w, OPTS)
    const placed = eventsOf(r.events, 'objective_updated').filter((e) => e.change === 'placed')
    expect(placed.map((e) => e.detail)).toEqual(['Bell Clapper lies here in plain sight.', 'A way to Bell Tower opens from here.'])
    const square = r.world.rooms[r.world.adventure.currentRoomId]!
    expect(square.groundItems.map((i) => i.name)).toContain('Bell Clapper')
    expect(Object.values(r.world.rooms).map((x) => x.name)).toContain('Bell Tower')
    expect(objectiveDebts(r.world.adventure)).toEqual([])
    // Bookkeeping, not the storyteller's call: the turn start is not "clamped".
    expect(r.outcomes[0]!.status).toBe('accepted')
  })

  it('a debt that cannot be placed is waived after the grace turns', () => {
    const full = patch(questWorld(), (x) => {
      const room = x.rooms[x.adventure.currentRoomId]!
      room.groundItems = Array.from({ length: 12 }, (_, i) => ({ ...room.groundItems[0]!, id: `item-90${i}-junk` }))
      room.exits = room.exits.map((e) => ({ ...e, targetRoomId: e.targetRoomId ?? 'room-99-x' }))
      room.exits.push(...Array.from({ length: 4 }, (_, i) => ({ id: `wall-${i}`, label: 'x', targetRoomId: 'room-99-x', locked: false, keyId: null })))
      x.adventure.turn = DEBT.primaryDueTurns[1] + DEBT.graceTurns * 2 - 1
    })
    const r = startTurn(full, OPTS)
    expect(primary(r.world).steps[0]!.gates.map((g) => g.state)).toEqual(['waived', 'waived', 'done'])
    expect(primary(r.world).steps[0]!.completedTurn).not.toBeNull()
  })

  it('a character debt is spawned in a free slot, hostile when a step says to defeat them', () => {
    const w = patch(questWorld(), (x) => {
      x.adventure.act = 3
      x.adventure.actStartedTurn = 20
      x.adventure.turn = 20 + DEBT.primaryDueTurns[3] + DEBT.graceTurns - 1
    })
    const r = startTurn(w, OPTS)
    const spawned = eventOf(r.events, 'character_spawned')
    expect(spawned).toMatchObject({ name: 'Drowned King', hostile: true, role: 'enemy' })
    expect(primary(r.world).steps[2]!.gates[0]!.character!.id).toBe(spawned.characterId)
  })
})

describe('side objectives (propose_objective)', () => {
  const PROPOSE = {
    title: 'The miller’s ring',
    description: 'The miller lost her ring in the well. Bring it back to her.',
    steps: [{ type: 'deliver_item', item: 'Silver Ring', character: 'Old Sexton' }],
    rewardGold: 999,
    rewardItem: { name: 'Lucky Charm', description: 'Warm.', class: 'misc', tags: ['magic'], spritePrompt: 'charm', value: 999 },
  }

  function withSexton(): { world: World; id: string } {
    return spawn(questWorld(), SEXTON)
  }

  it('is accepted, clamped to the act budget, and listed as a debt', () => {
    const { world, id } = withSexton()
    const r = ok(world, { name: 'propose_objective', args: { ...PROPOSE, giverCharacterId: id } })
    const o = r.world.adventure.objectives.find((x) => x.kind === 'secondary')!
    expect(o).toMatchObject({ id: 'obj-2', status: 'active', act: 1, giverCharacterId: id, reward: { gold: 30, label: 'Lucky Charm and a purse of coin' } })
    expect(o.reward!.item!.attributes.value).toBeLessThanOrEqual(25)
    expect(r.outcomes[0]).toMatchObject({ status: 'clamped' })
    expect(eventOf(r.events, 'objective_updated')).toMatchObject({ change: 'added', objectiveKind: 'secondary' })
    expect(objectiveDebts(r.world.adventure).map((d) => d.ref.name)).toContain('Silver Ring')
  })

  it('rejects what the engine cannot check, contradictions, done steps, wrong counts, numbers, act 3 and the cap', () => {
    const { world, id } = withSexton()
    const reason = (args: Record<string, unknown>, w = world) => apply(w, { name: 'propose_objective', args: { ...PROPOSE, ...args } }).rejections[0]?.reason ?? null
    expect(reason({ steps: [{ type: 'deliver_item', item: 'Silver Ring' }] })).toMatch(/needs a character/)
    expect(reason({ steps: [{ type: 'trust_at_least', character: id }] })).toMatch(/needs a level/)
    expect(reason({ steps: [{ type: 'defeat_character', character: id }, { type: 'trust_at_least', character: id, level: 'friendly' }] })).toMatch(/both defeated and won over/)
    expect(reason({ steps: [{ type: 'defeat_character', character: id }], keepAliveCharacter: id })).toMatch(/defeated and kept alive/)
    expect(reason({ steps: [{ type: 'meet_character', character: id }] })).toMatch(/already true/)
    expect(reason({ steps: [] })).toMatch(/1 to 2 steps/)
    expect(reason({ steps: [{ type: 'reach_room', room: 'A' }, { type: 'reach_room', room: 'B' }, { type: 'reach_room', room: 'C' }] })).toMatch(/1 to 2 steps/)
    expect(reason({ steps: [{ type: 'has_item', item: 'item-999-nothing' }] })).toMatch(/no item/)
    expect(reason({ steps: [{ type: 'has_item', item: 'player' }] })).toMatch(/player/)
    expect(reason({ title: 'Find 3 rings' })).toMatch(/without numbers/)
    expect(reason({}, at(world, { act: 3 }))).toMatch(/final act/)
    let w = world
    for (let i = 0; i < MAX_ACTIVE_SECONDARIES; i++) w = ok(w, { name: 'propose_objective', args: { ...PROPOSE, title: `Errand ${'abc'[i]}` } }).world
    expect(apply(w, { name: 'propose_objective', args: { ...PROPOSE, title: 'One too many' } }).rejections[0]).toMatchObject({ code: 'capacity' })
    // The model's function declaration stays flat: steps are objects with a type enum, no unions.
    const decl = toolDeclarations(['propose_objective'])[0]!
    expect(JSON.stringify(decl.parameters)).not.toMatch(/anyOf|oneOf|maxItems|maxLength/)
  })

  it('completes on delivery, pays the reward, and the delivered item may go to the right person only', () => {
    const { world, id } = withSexton()
    let w = ok(world, { name: 'propose_objective', args: { ...PROPOSE, giverCharacterId: id } }).world
    w = ok(w, { name: 'give_item', args: { newItem: { name: 'Silver Ring', description: 'Tarnished.', class: 'misc', tags: ['metal', 'valuable'], spritePrompt: 'ring' } } }).world
    const ring = itemId(w, 'Silver Ring')
    expect(protectedItems(w.adventure).get(ring)).toEqual({ title: 'The miller’s ring', deliverTo: [id] })
    // Protected: not dropped, not handed to someone else, not crafted away.
    expect(applyPlayerAction(w, { kind: 'drop', itemId: ring }, OPTS).rejections[0]).toMatchObject({ code: 'not_allowed', reason: expect.stringContaining('needed for the quest') })
    expect(apply(w, { name: 'take_item', args: { itemId: ring, reason: 'stolen' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
    const craft = { kind: 'craft' as const, itemIdA: ring, itemIdB: itemId(w, 'Torch'), result: { name: 'Ring Torch', description: 'x', class: 'tool' as const, tags: [], spritePrompt: 'x' } }
    expect(applyPlayerAction(w, craft, OPTS).rejections[0]).toMatchObject({ code: 'not_allowed' })
    const gold = w.adventure.player.gold
    const r = ok(w, { name: 'take_item', args: { itemId: ring, toCharacterId: id, reason: 'returned' } })
    const o = r.world.adventure.objectives.find((x) => x.kind === 'secondary')!
    expect(o.status).toBe('completed')
    expect(r.world.adventure.player.gold).toBe(gold + 30)
    // M12: the reward is announced with its cause (before M12 the gold arrived silently).
    expect(eventsOf(r.events, 'player_changed')).toEqual([expect.objectContaining({ stat: 'gold', delta: 30, kind: 'reward', cause: 'the reward for The miller’s ring' })])
    expect(r.world.adventure.player.hotbar.some((it) => it?.name === 'Lucky Charm')).toBe(true)
    expect(eventsOf(r.events, 'objective_updated').map((e) => e.change)).toEqual(['progress', 'completed'])
  })

  it('expires at the end of its act and fails visibly when someone it needs dies', () => {
    const { world, id } = withSexton()
    const w = ok(world, { name: 'propose_objective', args: { ...PROPOSE, giverCharacterId: id } }).world
    const advanced = startTurn(at(w, { turn: PACING.acts[1].forceAfterTurns - 1 }), OPTS)
    expect(advanced.world.adventure.objectives.find((x) => x.kind === 'secondary')).toMatchObject({ status: 'expired', closedReason: 'the moment has passed' })

    // The player kills the person the side quest needed: it fails (the main quest's keep-alive is
    // a different matter, tested below; here the sexton is not bound to it because of the patch).
    let cur = patch(w, (x) => {
      primaryOf(x.adventure)!.failConditions = []
    })
    for (let i = 0; i < 40 && cur.characters[id]!.status === 'active'; i++) {
      cur = cur.adventure.combat
        ? applyPlayerAction(cur, { kind: 'combat_attack', targetId: id, itemId: null }, OPTS).world
        : apply(cur, { name: 'attack', args: { attackerId: 'player', targetId: id } }).world
    }
    expect(cur.adventure.objectives.find((x) => x.kind === 'secondary')).toMatchObject({ status: 'failed', closedReason: 'Old Sexton has fallen' })
  })

  it('the story cannot kill or dismiss someone a quest needs', () => {
    const { world, id } = withSexton()
    let cur = world
    for (let i = 0; i < 2; i++) cur = ok(cur, { name: 'damage', args: { targetId: id, amount: 50, cause: 'a falling bell' } }).world
    expect(cur.characters[id]).toMatchObject({ status: 'active', stats: { hp: 1 } })
    expect(apply(cur, { name: 'damage', args: { targetId: id, amount: 2, cause: 'again' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
    expect(apply(world, { name: 'dismiss_character', args: { characterId: id, reason: 'leaves' } }).rejections[0]).toMatchObject({ code: 'not_allowed' })
  })
})

describe('primary failure runs the death flow', () => {
  function killSexton(w: World, id: string): ReturnType<typeof applyToolCalls> {
    let r = apply(w, { name: 'attack', args: { attackerId: 'player', targetId: id } })
    for (let i = 0; i < 40 && !r.events.some((e) => e.type === 'player_died'); i++) {
      r = r.world.adventure.combat
        ? applyPlayerAction(r.world, { kind: 'combat_attack', targetId: id, itemId: null }, OPTS)
        : apply(r.world, { name: 'attack', args: { attackerId: 'player', targetId: id } })
    }
    return r
  }

  it('costs a life, restores the checkpoint and brings the fallen back', () => {
    const { world, id } = spawn(questWorld(), SEXTON)
    const r = killSexton(world, id)
    const died = eventOf(r.events, 'player_died')
    expect(died).toMatchObject({ kind: 'objective_lost', cause: 'Old Sexton has fallen', deaths: 1, livesLeft: MAX_DEATHS - 1 })
    expect(died.summary).toMatch(/^The quest is lost/)
    expect(r.events.some((e) => e.type === 'checkpoint_restored')).toBe(true)
    expect(r.world.characters[id]).toMatchObject({ status: 'active', stats: { hp: SEXTON.stats.maxHp } })
    expect(r.world.adventure.player.deaths).toBe(1)
    expect(primary(r.world).status).toBe('active')
    expect(eventOf(r.events, 'objective_updated')).toMatchObject({ change: 'setback' })
  })

  it('on the last life it ends in the same defeat, worded as the quest lost', () => {
    const { world, id } = spawn(questWorld(), SEXTON)
    const r = killSexton(at(world, { player: { ...world.adventure.player, deaths: MAX_DEATHS - 1 } }), id)
    expect(r.world.adventure).toMatchObject({ status: 'ended', ending: { outcome: 'defeat', summary: 'The quest was lost for good: Old Sexton has fallen.' } })
    expect(primary(r.world)).toMatchObject({ status: 'failed', closedReason: 'Old Sexton has fallen' })
  })
})

describe('difficulty owned by code', () => {
  it('stall: hints, then eases skill checks by one step', () => {
    const w = at(questWorld(), { turn: STALL.easeAfter })
    expect(stallTurns(w.adventure)).toBe(STALL.easeAfter)
    const r = apply(w, { name: 'skill_check', args: { intent: 'climb', stat: 'might', difficulty: 'hard' } })
    expect(eventOf(r.events, 'skill_check')).toMatchObject({ difficulty: 'medium', dc: 12 })
    expect(r.outcomes[0]!.clamps[0]).toMatchObject({ field: 'difficulty', requested: 'hard', applied: 'medium' })
    expect(stallTurns(at(w, { turn: STALL.easeAfter - 1 }).adventure)).toBeLessThan(STALL.easeAfter)
  })

  it('rush: a milestone done far ahead of the pacing raises tension', () => {
    let w = at(questWorld(), { turn: 1 })
    w = ok(w, { name: 'give_item', args: { newItem: CLAPPER } }).world
    const before = w.adventure.tension
    const r = ok(w, [
      { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Tower', description: 'Tall.', backgroundPrompt: 'tower', exits: [] } },
      { name: 'move', args: { exitId: 'north' } },
    ])
    expect(r.world.adventure.tension).toBe(before + RUSH.tension)
    expect(primary(r.world).steps[0]!.completedTurn).toBe(1)
  })
})
