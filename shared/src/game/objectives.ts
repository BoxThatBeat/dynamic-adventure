import {
  MAX_ACTIVE_SECONDARIES,
  MAX_FAIL_CONDITIONS,
  MAX_GROUND_ITEMS,
  MAX_OBJECTIVES,
  PRIMARY_GATES_PER_ACT,
  RUSH,
  SECONDARY_GATES,
  SKILL_DCS,
  TRUST,
  rulesFor,
} from './balance'
import { budgetFor, clampItem } from './budgets'
import { reject, type Ctx } from './context'
import { changeGold, giveToPlayer, playerDies } from './effects'
import { carriedItems } from './wear'
import type { EventOf } from './events'
import {
  PLAYER_ID,
  type Act,
  type Adventure,
  type Character,
  type FailCondition,
  type Gate,
  type GateType,
  type Item,
  type Milestone,
  type Objective,
  type ObjectiveRef,
  type World,
} from './state'
import type { PrimaryProposal, StepProposal, ToolArgs } from './tools'
import { clampInt } from './util'

/**
 * Objectives (M11). The storyteller proposes; this module decides:
 *  - every step ("gate") is a condition checked against the world after each engine call
 *    (`updateObjectives`), so nothing but the world state can tick, complete or fail one;
 *  - things an objective needs that are not in the story yet are "debts", bound by name when
 *    they appear, listed for the storyteller with a due turn, and placed by the engine itself
 *    (engine.ts placeOverdueDebts) when the storyteller is too late: a debt never fails the player;
 *  - items an open step needs cannot be dropped, used up, broken or crafted away, and the story
 *    cannot kill or dismiss the characters it needs (only the player's own fight can);
 *  - the primary's fail condition ("keep X alive") runs the very same flow as the player dying.
 * Every player-facing string here is in-fiction and free of numbers (M10 rule).
 */

// ================================================================ lookups

/** The objectives list (tolerates hand-built adventures from before M11 without the field). */
export function objectivesOf(adv: Pick<Adventure, 'objectives'>): Objective[] {
  return adv.objectives ?? []
}

export function primaryOf(adv: Pick<Adventure, 'objectives'>): Objective | null {
  return objectivesOf(adv).find((o) => o.kind === 'primary') ?? null
}

export function activeSecondaries(adv: Pick<Adventure, 'objectives'>): Objective[] {
  return objectivesOf(adv).filter((o) => o.kind === 'secondary' && o.status === 'active')
}

/** The milestone being worked on: the primary's for the current act, a secondary's only one. */
export function currentMilestone(o: Objective, act: Act): Milestone | null {
  return o.kind === 'primary' ? (o.steps.find((m) => m.act === act) ?? null) : (o.steps[0] ?? null)
}

export function milestoneDone(m: Milestone): boolean {
  return m.gates.every((g) => g.state !== 'open')
}

export function gateRefs(g: Gate): ObjectiveRef[] {
  return [g.item, g.room, g.character].filter((r): r is ObjectiveRef => r !== null)
}

/**
 * Why advance_act must wait for the main quest (null: it need not). Old saves without a primary,
 * a finished primary and an empty milestone never block.
 */
export function milestoneBlock(adv: Pick<Adventure, 'objectives' | 'act'>): string | null {
  const primary = primaryOf(adv)
  if (!primary || primary.status !== 'active') return null
  const m = currentMilestone(primary, adv.act)
  if (!m || milestoneDone(m)) return null
  const open = m.gates.filter((g) => g.state === 'open').map((g) => g.label)
  return `the main quest's milestone for act ${adv.act} is not complete yet (still open: ${open.join('; ')})`
}

/** Why end_adventure may not be a victory (null: it may). */
export function victoryBlock(adv: Pick<Adventure, 'objectives' | 'act'>): string | null {
  const primary = primaryOf(adv)
  if (!primary || primary.status === 'completed') return null
  return `victory needs the main quest "${primary.title}" complete; finish it first, or end as bittersweet or tragedy`
}

/** Story turns without progress on the primary's current milestone (0 when nothing is open). */
export function stallTurns(adv: Pick<Adventure, 'objectives' | 'act' | 'turn' | 'actStartedTurn'>): number {
  const primary = primaryOf(adv)
  if (!primary || primary.status !== 'active') return 0
  const m = currentMilestone(primary, adv.act)
  if (!m || milestoneDone(m)) return 0
  return Math.max(0, adv.turn - Math.max(primary.lastProgressTurn, adv.actStartedTurn))
}

/** Skill-check difficulty after the stall counter's easing (one step easier once stuck). */
export function easedDifficulty(adv: Adventure, difficulty: keyof typeof SKILL_DCS): keyof typeof SKILL_DCS {
  if (stallTurns(adv) < rulesFor(adv).stall.easeAfter) return difficulty
  const order = Object.keys(SKILL_DCS) as (keyof typeof SKILL_DCS)[]
  return order[Math.max(0, order.indexOf(difficulty) - 1)]!
}

// ================================================================ debts

export interface Debt {
  kind: 'objective'
  objective: Objective
  ref: ObjectiveRef
  /** From this turn the storyteller is told it is overdue. */
  dueTurn: number
  /** From this turn's start the engine places it itself. */
  placeTurn: number
  /** A defeat_character step needs it (the engine then places a foe). */
  foe: boolean
}

/**
 * Outstanding debts: refs of open steps in active objectives (the primary's current milestone
 * only) that are not in the story yet. Deduplicated per objective by kind and name.
 */
export function objectiveDebts(adv: Pick<Adventure, 'objectives' | 'act' | 'actStartedTurn' | 'pacingProfile'>): Debt[] {
  const DEBT = rulesFor(adv).debt
  const out: Debt[] = []
  for (const o of objectivesOf(adv)) {
    if (o.status !== 'active') continue
    const m = currentMilestone(o, adv.act)
    if (!m || m.completedTurn !== null) continue
    const due = o.kind === 'primary' ? adv.actStartedTurn + DEBT.primaryDueTurns[adv.act] : o.createdTurn + DEBT.secondaryDueTurns
    const seen = new Set<string>()
    for (const g of m.gates) {
      if (g.state !== 'open') continue
      for (const ref of gateRefs(g)) {
        const key = `${ref.kind}:${nameKey(ref.name)}`
        if (ref.id !== null || seen.has(key)) continue
        seen.add(key)
        const foe = m.gates.some((x) => x.state === 'open' && x.type === 'defeat_character' && x.character && sameRef(x.character, ref))
        out.push({ kind: 'objective', objective: o, ref, dueTurn: due, placeTurn: due + DEBT.graceTurns, foe })
      }
    }
  }
  return out
}

// ================================================================ protection

export interface ItemGuard {
  title: string
  /** Characters the item may be handed to (deliver_item targets). */
  deliverTo: string[]
}

/** Items an open step of an active objective needs, with who may receive them. */
export function protectedItems(adv: Pick<Adventure, 'objectives'>): Map<string, ItemGuard> {
  const out = new Map<string, ItemGuard>()
  for (const o of objectivesOf(adv)) {
    if (o.status !== 'active') continue
    for (const m of o.steps) {
      for (const g of m.gates) {
        if (g.state !== 'open' || !g.item?.id) continue
        const guard = out.get(g.item.id) ?? { title: o.title, deliverTo: [] }
        if (g.type === 'deliver_item' && g.character?.id) guard.deliverTo.push(g.character.id)
        out.set(g.item.id, guard)
      }
    }
  }
  return out
}

/** Characters an active objective needs alive (open non-defeat steps, keep-alive conditions). */
export function neededCharacters(adv: Pick<Adventure, 'objectives'>): Map<string, string> {
  const out = new Map<string, string>()
  for (const o of objectivesOf(adv)) {
    if (o.status !== 'active') continue
    for (const fc of o.failConditions) if (fc.character.id) out.set(fc.character.id, o.title)
    for (const m of o.steps) {
      for (const g of m.gates) {
        if (g.state === 'open' && g.type !== 'defeat_character' && g.character?.id) out.set(g.character.id, o.title)
      }
    }
  }
  return out
}

/** Reject removing an item an objective needs (a delivery to the right person is allowed). */
export function guardItemRemoval(ctx: Ctx, item: Item, toCharacterId: string | null): void {
  const guard = protectedItems(ctx.adv).get(item.id)
  if (!guard) return
  if (toCharacterId && guard.deliverTo.includes(toCharacterId)) return
  reject('not_allowed', `${item.name} is needed for the quest "${guard.title}"; it cannot be given up, used up or lost`)
}

export function isItemProtected(adv: Pick<Adventure, 'objectives'>, itemId: string): boolean {
  return protectedItems(adv).has(itemId)
}

// ================================================================ names and refs

const ARTICLES = new Set(['the', 'a', 'an'])

/** Comparable words of a name: lower case, punctuation and articles removed. */
export function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !ARTICLES.has(w))
}

export function nameKey(name: string): string {
  return nameWords(name).join(' ')
}

/** 2 = same name, 1 = every word of the wanted name is in the candidate's ("key" ⊂ "rusty key"), 0 = no match. */
function nameMatch(wanted: string, candidate: string): number {
  const a = nameWords(wanted)
  const b = nameWords(candidate)
  if (!a.length || !b.length) return 0
  if (a.join(' ') === b.join(' ')) return 2
  const set = new Set(b)
  return a.every((w) => set.has(w)) ? 1 : 0
}

function sameRef(a: ObjectiveRef, b: ObjectiveRef): boolean {
  return a.kind === b.kind && (a.id !== null && b.id !== null ? a.id === b.id : nameKey(a.name) === nameKey(b.name))
}

interface Candidate {
  id: string
  name: string
  rank: number
}

function candidatesOf(world: World, kind: ObjectiveRef['kind']): Candidate[] {
  const adv = world.adventure
  if (kind === 'room') return Object.values(world.rooms).map((r) => ({ id: r.id, name: r.name, rank: 0 }))
  if (kind === 'character') {
    return Object.values(world.characters)
      .filter((c) => c.status !== 'departed')
      .map((c) => ({ id: c.id, name: c.name, rank: c.status === 'active' ? 0 : 1 }))
  }
  const out: Candidate[] = []
  // M22: what the player wears is theirs too.
  for (const it of carriedItems(adv.player)) out.push({ id: it.id, name: it.name, rank: 0 })
  for (const room of Object.values(world.rooms)) for (const it of room.groundItems) out.push({ id: it.id, name: it.name, rank: room.id === adv.currentRoomId ? 1 : 2 })
  for (const c of Object.values(world.characters)) for (const it of c.inventory) out.push({ id: it.id, name: it.name, rank: 3 })
  return out
}

/** Best entity of a kind for a name (exact before partial, then nearest, then id order). */
export function findByName(world: World, kind: ObjectiveRef['kind'], name: string): Candidate | null {
  let best: { c: Candidate; score: number } | null = null
  for (const c of candidatesOf(world, kind)) {
    const score = nameMatch(name, c.name)
    if (!score) continue
    if (!best || score > best.score || (score === best.score && (c.rank < best.c.rank || (c.rank === best.c.rank && c.id < best.c.id)))) best = { c, score }
  }
  return best?.c ?? null
}

export function refExists(world: World, ref: ObjectiveRef): boolean {
  if (!ref.id) return false
  if (ref.kind === 'room') return !!world.rooms[ref.id]
  if (ref.kind === 'character') {
    const c = world.characters[ref.id]
    return !!c && c.status !== 'departed'
  }
  return candidatesOf(world, 'item').some((c) => c.id === ref.id)
}

/**
 * Bind unbound refs of active objectives by name, and unbind refs whose thing vanished (so it
 * becomes a debt again and is placed anew). Mutates the world's objectives.
 */
export function bindRefs(world: World): void {
  for (const o of objectivesOf(world.adventure)) {
    if (o.status !== 'active') continue
    const refs = [...o.steps.flatMap((m) => m.gates.filter((g) => g.state === 'open').flatMap(gateRefs)), ...o.failConditions.map((f) => f.character)]
    for (const ref of refs) {
      if (ref.id !== null && !refExists(world, ref)) ref.id = null
      if (ref.id === null) ref.id = findByName(world, ref.kind, ref.name)?.id ?? null
    }
  }
}

// ================================================================ conditions

/** Is the gate's condition true in this world right now? (Pure; latching happens in updateObjectives.) */
export function gateMet(world: World, g: Gate): boolean {
  const adv = world.adventure
  const c = g.character?.id ? world.characters[g.character.id] : undefined
  switch (g.type) {
    case 'has_item':
      return !!g.item?.id && carriedItems(adv.player).some((it) => it.id === g.item!.id)
    case 'reach_room':
      return !!g.room?.id && adv.currentRoomId === g.room.id
    case 'meet_character':
      return !!c && c.status === 'active' && c.roomId === adv.currentRoomId
    case 'defeat_character':
      return !!c && c.status === 'defeated'
    case 'trust_at_least':
      return !!c && c.status === 'active' && c.trust >= TRUST.tiers[g.level ?? 'friendly']
    case 'deliver_item':
      return !!c && !!g.item?.id && c.inventory.some((it) => it.id === g.item!.id)
  }
}

/** A step that can never be met any more: the person it needs is gone (not a defeat step). */
function gateLost(world: World, g: Gate): Character | null {
  if (g.type === 'defeat_character' || !g.character?.id) return null
  const c = world.characters[g.character.id]
  return c && c.status === 'defeated' ? c : null
}

// ================================================================ labels (in fiction, no numbers)

const HAS_DIGIT = /\d/

export function defaultGateLabel(type: GateType, refs: { item?: string; room?: string; character?: string }, level: Gate['level']): string {
  switch (type) {
    case 'has_item':
      return `Find ${refs.item}`
    case 'reach_room':
      return `Reach ${refs.room}`
    case 'meet_character':
      return `Meet ${refs.character}`
    case 'defeat_character':
      return `Overcome ${refs.character}`
    case 'trust_at_least':
      return level === 'devoted' ? `Earn ${refs.character}'s loyalty` : `Win ${refs.character}'s trust`
    case 'deliver_item':
      return `Bring ${refs.item} to ${refs.character}`
  }
}

export function keepAliveLabel(name: string): string {
  return `Keep ${name} alive: if they fall, the quest is lost.`
}

function cleanText(text: string | undefined, max: number): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

// ================================================================ building objectives from proposals

const REQUIRED: Record<GateType, ('item' | 'room' | 'character' | 'level')[]> = {
  has_item: ['item'],
  reach_room: ['room'],
  meet_character: ['character'],
  defeat_character: ['character'],
  trust_at_least: ['character', 'level'],
  deliver_item: ['item', 'character'],
}

const ID_PREFIX: Record<string, ObjectiveRef['kind']> = { item: 'item', room: 'room', char: 'character' }

/** A ref from a proposal: an existing id of the right kind, or a name (bound now if it matches something). */
export function resolveRef(world: World, kind: ObjectiveRef['kind'], raw: string): ObjectiveRef | string {
  const text = raw.trim()
  if (!text) return `the ${kind} is empty`
  if (text.toLowerCase() === PLAYER_ID) return 'the player cannot be the target of a step'
  const idLike = /^(item|room|char)-\d+-/.exec(text)
  if (idLike) {
    const prefixKind = ID_PREFIX[idLike[1]!]!
    if (prefixKind !== kind) return `"${text}" is not a ${kind}`
    const found = candidatesOf(world, kind).find((c) => c.id === text)
    if (!found) return `there is no ${kind} "${text}" in the story`
    return { kind, name: found.name.slice(0, 60), id: found.id }
  }
  const name = text.slice(0, 60)
  const found = findByName(world, kind, name)
  return { kind, name: found ? found.name.slice(0, 60) : name, id: found?.id ?? null }
}

/** Build one gate; a string is the reason it cannot be checked. */
function buildGate(world: World, step: StepProposal, id: string): Gate | string {
  for (const field of REQUIRED[step.type]) {
    if (!step[field]?.trim()) return `a ${step.type} step needs ${field === 'level' ? 'a level (friendly or devoted)' : `a ${field}`}`
  }
  const refs: Partial<Record<'item' | 'room' | 'character', ObjectiveRef>> = {}
  for (const kind of ['item', 'room', 'character'] as const) {
    if (!REQUIRED[step.type].includes(kind)) continue
    const ref = resolveRef(world, kind, step[kind]!)
    if (typeof ref === 'string') return ref
    refs[kind] = ref
  }
  const level = step.type === 'trust_at_least' ? (step.level ?? 'friendly') : null
  const proposed = cleanText(step.label, 100)
  const label =
    proposed && !HAS_DIGIT.test(proposed)
      ? proposed
      : defaultGateLabel(step.type, { item: refs.item?.name, room: refs.room?.name, character: refs.character?.name }, level)
  return { id, type: step.type, label: label.slice(0, 100), item: refs.item ?? null, room: refs.room ?? null, character: refs.character ?? null, level, state: 'open', doneTurn: null }
}

/**
 * Why a set of gates and keep-alive conditions contradict each other (null: they do not): the
 * same name used for two kinds of thing; someone to defeat who must also be won over, given
 * something or kept alive; the same step twice.
 */
function contradiction(gates: readonly Gate[], keepAlive: readonly FailCondition[], milestone: readonly Gate[] = gates): string | null {
  const kinds = new Map<string, string>()
  for (const ref of [...gates.flatMap(gateRefs), ...keepAlive.map((f) => f.character)]) {
    const key = nameKey(ref.name)
    const seen = kinds.get(key)
    if (seen && seen !== ref.kind) return `"${ref.name}" cannot be both a ${seen} and a ${ref.kind}`
    kinds.set(key, ref.kind)
  }
  const foes = gates.filter((g) => g.type === 'defeat_character' && g.character).map((g) => g.character!)
  for (const foe of foes) {
    if (keepAlive.some((f) => sameRef(f.character, foe))) return `${foe.name} cannot be both defeated and kept alive`
    const clash = gates.find((g) => (g.type === 'trust_at_least' || g.type === 'deliver_item') && g.character && sameRef(g.character, foe))
    if (clash) return `${foe.name} cannot be both defeated and ${clash.type === 'trust_at_least' ? 'won over' : 'given something'}`
  }
  const sig = milestone.map((g) => `${g.type}|${gateRefs(g).map((r) => `${r.kind}:${nameKey(r.name)}`).join(',')}|${g.level ?? ''}`)
  if (new Set(sig).size !== sig.length) return 'the same step is listed twice'
  return null
}

function keepAliveConditions(world: World, names: readonly string[]): { conditions: FailCondition[]; errors: string[] } {
  const conditions: FailCondition[] = []
  const errors: string[] = []
  for (const raw of names.slice(0, MAX_FAIL_CONDITIONS)) {
    const ref = resolveRef(world, 'character', raw)
    if (typeof ref === 'string') {
      errors.push(ref)
      continue
    }
    if (ref.id && world.characters[ref.id]?.status === 'defeated') {
      errors.push(`${ref.name} has already fallen`)
      continue
    }
    if (conditions.some((c) => sameRef(c.character, ref))) continue
    conditions.push({ type: 'character_dies', character: ref, label: keepAliveLabel(ref.name) })
  }
  return { conditions, errors }
}

/**
 * The adventure's primary objective from the setup proposal (createAdventure). Lenient: steps
 * that cannot be checked or contradict earlier ones are dropped, each act keeps at most
 * PRIMARY_GATES_PER_ACT steps. A milestone left empty simply never blocks its act.
 */
export function buildPrimary(world: World, p: PrimaryProposal): Objective {
  let n = 0
  const keep = keepAliveConditions(world, p.keepAlive ?? [])
  const all: Gate[] = []
  const steps: Milestone[] = ([1, 2, 3] as const).map((act) => {
    const gates: Gate[] = []
    for (const step of p.milestones[act - 1]?.steps ?? []) {
      if (gates.length >= PRIMARY_GATES_PER_ACT) break
      const gate = buildGate(world, step, `g${n + 1}`)
      if (typeof gate === 'string') continue
      if (contradiction([...all, gate], keep.conditions, [...gates, gate])) continue
      n += 1
      gates.push(gate)
      all.push(gate)
    }
    return { act, gates, completedTurn: null }
  })
  const title = cleanText(p.title, 100) || world.adventure.outline.acts[2]?.goal.slice(0, 100) || 'The quest'
  return {
    id: 'obj-1',
    kind: 'primary',
    title,
    description: cleanText(p.description, 400),
    status: 'active',
    act: 1,
    steps,
    reward: null,
    giverCharacterId: null,
    failConditions: keep.conditions,
    closedReason: null,
    createdTurn: world.adventure.turn,
    lastProgressTurn: world.adventure.turn,
    closedTurn: null,
  }
}

/** propose_objective (engine handler): validate strictly, clamp the reward, add the side quest. */
export function acceptProposal(ctx: Ctx, args: ToolArgs<'propose_objective'>): Objective {
  const adv = ctx.adv
  const world = ctx.world
  adv.objectives ??= []
  if (adv.act === 3) reject('not_allowed', 'the final act has no room for side quests; steer toward the main quest')
  if (activeSecondaries(adv).length >= MAX_ACTIVE_SECONDARIES) reject('capacity', `the player already has ${MAX_ACTIVE_SECONDARIES} side quests open`)
  if (adv.objectives.length >= MAX_OBJECTIVES) reject('capacity', 'this story has had enough side quests')
  const title = cleanText(args.title, 100)
  const description = cleanText(args.description, 400)
  if (!title) reject('invalid_args', 'the side quest needs a title')
  if (HAS_DIGIT.test(title) || HAS_DIGIT.test(description)) reject('invalid_args', 'title and description are read by the player: write them in fiction, without numbers')
  if (adv.objectives.some((o) => o.status === 'active' && nameKey(o.title) === nameKey(title))) reject('invalid_args', `a quest called "${title}" is already open`)
  if (args.steps.length < SECONDARY_GATES.min || args.steps.length > SECONDARY_GATES.max) {
    reject('invalid_args', `a side quest has ${SECONDARY_GATES.min} to ${SECONDARY_GATES.max} steps (got ${args.steps.length})`)
  }
  const gates: Gate[] = []
  for (const [i, step] of args.steps.entries()) {
    const gate = buildGate(world, step, `g${i + 1}`)
    if (typeof gate === 'string') reject('invalid_args', `step ${i + 1} cannot be checked: ${gate}`)
    for (const ref of gateRefs(gate)) {
      const c = ref.kind === 'character' && ref.id ? world.characters[ref.id] : undefined
      if (c && c.status !== 'active' && gate.type !== 'defeat_character') reject('not_allowed', `${c.name} is no longer in the story`)
      if (c && gate.type === 'defeat_character' && c.status === 'defeated') reject('not_allowed', `${c.name} is already defeated`)
    }
    if (gateMet(world, gate)) reject('invalid_args', `step ${i + 1} ("${gate.label}") is already true; propose something the player has not done yet`)
    gates.push(gate)
  }
  const keep = keepAliveConditions(world, args.keepAliveCharacter ? [args.keepAliveCharacter] : [])
  if (keep.errors.length) reject('invalid_args', keep.errors[0]!)
  const clash = contradiction(gates, keep.conditions)
  if (clash) reject('invalid_args', clash)

  let giver: string | null = null
  if (args.giverCharacterId) {
    const ref = resolveRef(world, 'character', args.giverCharacterId)
    const c = typeof ref === 'string' || !ref.id ? undefined : world.characters[ref.id]
    if (c && c.status === 'active') giver = c.id
    else ctx.clamp('giverCharacterId', args.giverCharacterId, null, 'not a character in the story')
  }

  const budget = budgetFor(adv.act)
  let gold = 0
  if (args.rewardGold !== undefined && args.rewardGold > 0) {
    gold = clampInt(args.rewardGold, 0, budget.goldMax)
    if (gold !== args.rewardGold) ctx.clamp('rewardGold', args.rewardGold, gold, `act ${adv.act} max ${budget.goldMax}`)
  }
  const item = args.rewardItem
    ? clampItem(args.rewardItem, { id: ctx.nextId('item', args.rewardItem.name || 'reward'), act: adv.act, turn: adv.turn, origin: 'character', keyId: null, prefix: 'rewardItem.' }, ctx.clamp.bind(ctx))
    : null
  const rewardLabel = [item?.name, gold > 0 ? 'a purse of coin' : null].filter(Boolean).join(' and ')

  const objective: Objective = {
    id: `obj-${adv.objectives.length + 1}`,
    kind: 'secondary',
    title,
    description,
    status: 'active',
    act: adv.act,
    steps: [{ act: adv.act, gates, completedTurn: null }],
    reward: gold > 0 || item ? { gold, item, label: rewardLabel } : null,
    giverCharacterId: giver,
    failConditions: keep.conditions,
    closedReason: null,
    createdTurn: adv.turn,
    lastProgressTurn: adv.turn,
    closedTurn: null,
  }
  adv.objectives.push(objective)
  emitObjective(ctx, objective, 'added', null, description || title)
  return objective
}

// ================================================================ evaluation (after every engine call)

type Change = EventOf<'objective_updated'>['change']

const SUMMARY: Record<Change, (o: Objective, detail: string) => string> = {
  added: (o) => `${o.kind === 'primary' ? 'The main quest' : 'A new side quest'}: ${o.title}.`,
  progress: (_o, d) => `Quest step done: ${d}.`,
  waived: (_o, d) => `The story moves on without this step: ${d}.`,
  milestone: (o) => `A chapter of "${o.title}" is complete.`,
  completed: (o, d) => `Quest complete: ${o.title}.${d ? ` ${d}` : ''}`,
  failed: (o, d) => `Quest failed: ${o.title} (${d}).`,
  expired: (o) => `The chance has passed: ${o.title}.`,
  placed: (_o, d) => d,
  setback: (_o, d) => `All seemed lost: ${d}.`,
}

export function emitObjective(ctx: Ctx, o: Objective, change: Change, gateId: string | null, detail: string): void {
  ctx.emit({
    type: 'objective_updated',
    summary: SUMMARY[change](o, detail),
    objectiveId: o.id,
    objectiveKind: o.kind,
    change,
    title: o.title,
    gateId,
    detail,
  })
}

function closeObjective(ctx: Ctx, o: Objective, status: 'completed' | 'failed' | 'expired', reason: string | null): void {
  o.status = status
  o.closedTurn = ctx.adv.turn
  o.closedReason = reason
}

/**
 * Bring a fallen character back (the primary's fail condition rewinds like a death: the checkpoint
 * is restored, and so is the person who had to survive). They stand where they fell if that place
 * is free, else in the room's first free slot, else (no room) unseen until a slot frees up.
 */
function revive(ctx: Ctx, c: Character): void {
  c.status = 'active'
  c.stats.hp = c.stats.maxHp
  const room = c.roomId ? ctx.world.rooms[c.roomId] : undefined
  if (!room) return
  const own = room.slots.find((s) => s.id === c.slotId && !s.characterId)
  const slot = own ?? room.slots.find((s) => !s.characterId)
  if (slot) {
    slot.characterId = c.id
    c.slotId = slot.id
  } else c.slotId = null
}

/** The primary's keep-alive condition broke: the very same flow as the player dying (M11). */
function loseObjective(ctx: Ctx, primary: Objective, fallen: Character): void {
  revive(ctx, fallen)
  const cause = `${fallen.name} has fallen`
  playerDies(ctx, cause, 'objective_lost')
  if (ctx.adv.status === 'ended') {
    closeObjective(ctx, primary, 'failed', cause)
    emitObjective(ctx, primary, 'failed', null, cause)
  } else {
    // Not lost for good: like a death, time turns back; the objective stays open.
    emitObjective(ctx, primary, 'setback', null, `${cause}, but time turns back and ${fallen.name} lives again`)
  }
}

function giveReward(ctx: Ctx, o: Objective): void {
  const reward = o.reward
  if (!reward) return
  if (reward.gold > 0) changeGold(ctx, reward.gold, `the reward for ${o.title}`, 'reward')
  if (!reward.item) return
  const room = ctx.world.rooms[ctx.adv.currentRoomId]
  const space = ctx.adv.player.hotbar.some((it) => it === null) || (room?.groundItems.length ?? MAX_GROUND_ITEMS) < MAX_GROUND_ITEMS
  if (!space) return
  const giver = o.giverCharacterId ? ctx.world.characters[o.giverCharacterId] : undefined
  giveToPlayer(ctx, reward.item, giver ? 'character' : 'new', giver?.id ?? null, 0)
}

function completeMilestone(ctx: Ctx, o: Objective, m: Milestone): void {
  const adv = ctx.adv
  m.completedTurn = adv.turn
  if (o.kind === 'secondary') {
    closeObjective(ctx, o, 'completed', null)
    giveReward(ctx, o)
    emitObjective(ctx, o, 'completed', null, o.reward ? `Reward: ${o.reward.label}.` : '')
    return
  }
  // Rush: a milestone falling much faster than the act's pacing adds pressure (a complication).
  const inAct = adv.turn - adv.actStartedTurn
  if (m.act === adv.act && m.gates.length > 0 && inAct < rulesFor(adv).pacing.acts[adv.act].minTurns * RUSH.fraction) ctx.addTension(RUSH.tension, 'the player raced ahead')
  if (m.act === 3 || o.steps.every((s) => s.completedTurn !== null)) {
    closeObjective(ctx, o, 'completed', null)
    emitObjective(ctx, o, 'completed', null, '')
  } else if (m.gates.length > 0) emitObjective(ctx, o, 'milestone', null, '')
}

/**
 * After every engine call (engine.ts runOne): bind refs by name, check fail conditions, latch
 * gates whose condition holds, complete milestones and objectives. The only code that changes an
 * objective's progress.
 */
export function updateObjectives(ctx: Ctx): void {
  const adv = ctx.adv
  if (adv.status !== 'active' || !adv.objectives?.length) return
  bindRefs(ctx.world)
  const primary = primaryOf(adv)
  if (primary?.status === 'active') {
    for (const fc of primary.failConditions) {
      const c = fc.character.id ? ctx.world.characters[fc.character.id] : undefined
      if (c?.status === 'defeated') {
        loseObjective(ctx, primary, c)
        return
      }
    }
  }
  for (const o of adv.objectives) {
    if (o.status !== 'active') continue
    if (o.kind === 'secondary') {
      const needed = [...o.failConditions.map((f) => f.character.id), ...o.steps.flatMap((m) => m.gates.filter((g) => g.state === 'open' && g.type !== 'defeat_character').map((g) => g.character?.id ?? null))]
      const fallen = needed.map((id) => (id ? ctx.world.characters[id] : undefined)).find((c) => c?.status === 'defeated')
      if (fallen) {
        const why = `${fallen.name} has fallen`
        closeObjective(ctx, o, 'failed', why)
        emitObjective(ctx, o, 'failed', null, why)
        continue
      }
    }
    const m = currentMilestone(o, adv.act)
    if (!m || m.completedTurn !== null) continue
    for (const g of m.gates) {
      if (g.state !== 'open') continue
      if (gateMet(ctx.world, g)) {
        g.state = 'done'
        g.doneTurn = adv.turn
        o.lastProgressTurn = adv.turn
        emitObjective(ctx, o, 'progress', g.id, g.label)
      } else if (o.kind === 'primary' && gateLost(ctx.world, g)) {
        // The person this step needed is gone and nothing said they had to live: never strand the player.
        g.state = 'waived'
        g.doneTurn = adv.turn
        o.lastProgressTurn = adv.turn
        emitObjective(ctx, o, 'waived', g.id, g.label)
      }
    }
    if (milestoneDone(m)) completeMilestone(ctx, o, m)
  }
}

/**
 * The act changed (effects.ts advanceAct). A forced change waives the primary's unfinished steps
 * of the old act (the story moved on; never a failure); side quests of the old act expire.
 */
export function onActAdvanced(ctx: Ctx, from: Act, forced: boolean): void {
  for (const o of objectivesOf(ctx.adv)) {
    if (o.status !== 'active') continue
    if (o.kind === 'secondary' && o.act <= from) {
      closeObjective(ctx, o, 'expired', 'the moment has passed')
      emitObjective(ctx, o, 'expired', null, 'the moment has passed')
      continue
    }
    if (o.kind !== 'primary') continue
    const m = o.steps.find((s) => s.act === from)
    if (!m || m.completedTurn !== null) continue
    if (forced) {
      for (const g of m.gates) {
        if (g.state !== 'open') continue
        g.state = 'waived'
        g.doneTurn = ctx.adv.turn
        emitObjective(ctx, o, 'waived', g.id, g.label)
      }
    }
    m.completedTurn = ctx.adv.turn
    o.lastProgressTurn = ctx.adv.turn
  }
  const primary = primaryOf(ctx.adv)
  if (primary?.status === 'active') primary.lastProgressTurn = ctx.adv.turn
}

/** The story ended: open side quests close with it. */
export function onAdventureEnded(ctx: Ctx): void {
  for (const o of objectivesOf(ctx.adv)) {
    if (o.status === 'active' && o.kind === 'secondary') closeObjective(ctx, o, 'expired', 'the story ended first')
  }
}

/** Mark the steps that need a ref as waived (an overdue thing the engine could not place either). */
export function waiveDebt(ctx: Ctx, debt: Debt): void {
  const o = liveObjective(ctx, debt.objective.id)
  const live = o ? currentMilestone(o, ctx.adv.act) : null
  if (!o || !live) return
  for (const g of live.gates) {
    if (g.state === 'open' && gateRefs(g).some((r) => r.id === null && sameRef(r, debt.ref))) {
      g.state = 'waived'
      g.doneTurn = ctx.adv.turn
      emitObjective(ctx, o, 'waived', g.id, g.label)
    }
  }
  if (milestoneDone(live)) completeMilestone(ctx, o, live)
}

/** Objective with this id in the working world (debts hold copies from an earlier read). */
export function liveObjective(ctx: Ctx, id: string): Objective | undefined {
  return objectivesOf(ctx.adv).find((o) => o.id === id)
}

/** The engine names debts by their ref; exported for the context builder. */
export function debtLabel(ref: ObjectiveRef): string {
  return `${ref.kind} "${ref.name}"`
}
