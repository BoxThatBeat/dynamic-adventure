import { z } from 'zod'
import {
  BASE_VARIANT_KEY,
  BOSS_MIN_ACT,
  HOTBAR_SIZE,
  MAX_EXITS_PER_ROOM,
  MAX_CHARACTER_INVENTORY,
  MAX_DEATHS,
  MAX_ENEMIES_IN_COMBAT,
  MAX_GROUND_ITEMS,
  MAX_ITEMS_PER_PROPOSAL,
  MAX_ROOMS,
  MAX_SCARS_PER_ROOM,
  SKILL,
  SKILL_DCS,
  TEXT_LIMITS,
  TRUST,
  rulesFor,
  tensionRise,
} from './balance'
import { budgetFor, clampItem, clampStats, clampText } from './budgets'
import {
  applyCombatAction,
  joinCombat,
  makeHostile,
  makePeace,
  passCombatTurn,
  playerAttacks,
  playerCombatTurn,
  playerWeapon,
  recordEncounter,
  startCombat,
  applyHealingItem,
  type CombatAction,
} from './combat'
import { Ctx, RuleRejection, reject, type DrawOptions } from './context'
import { recipePairKey } from './crafting'
import { rollD20, type DiceRoll } from './dice'
import {
  addVariant,
  advanceAct,
  restoreBaseSprite,
  damageCharacter,
  damagePlayer,
  departCharacter,
  endAdventure,
  enterRoom,
  findCharacter,
  giveToPlayer,
  healCharacter,
  healPlayer,
  removeFromHotbar,
  requireCharacter,
  requireHotbarItem,
  requirePresent,
  readPlayerStat,
  setPlayerStat,
  spendUse,
} from './effects'
import { PLAYER_STATS, type CallOutcome, type PlayerStat, type RejectionCode, type ResolvedEvent } from './events'
import {
  acceptProposal,
  bindRefs,
  easedDifficulty,
  protectedItems,
  emitObjective,
  isItemProtected,
  liveObjective,
  neededCharacters,
  updateObjectives,
  victoryBlock,
  waiveDebt,
  type Debt,
} from './objectives'
import { TRADER_STATS, capFoeStats, nextEncounterKind, storyDebts, type CastRequest, type OwedCast } from './debts'
import { checkEnd, placesNeeded, placesThisAct, turnsInAct } from './pacing'
import { pickVoice } from './voices'
import { equipItem, unequipSlot } from './equipment'
import { PLAYER_ID, WearSlotSchema, compactHotbar, type Character, type Item, type ItemTag, type Orientation, type StatName, type World } from './state'
import { ItemProposalSchema, parseToolCall, type ItemProposal, type ToolArgs, type ToolCall, type ToolName } from './tools'
import { TradeActionSchema, buyFrom, isTrader, sellTo } from './trade'
import { applyTrustDelta, trustChangeSummary, trustEffects, trustTier } from './trust'
import { clampInt, slugify } from './util'
import { effectiveStats } from './wear'
import {
  buildRoom,
  charactersInRoom,
  currentBackgroundTarget,
  currentRoom,
  HANDS_FULL,
  firstFreeSlot,
  hotbarIndexOf,
  initBackgroundVariant,
  itemIconRequest,
  oppositeExitId,
  scarEditsLeft,
  scarRequest,
  spriteRequest,
} from './world'

// ================================================================ public types

export interface EngineOptions {
  /** The client's current screen orientation (backgrounds are generated for it only). */
  orientation: Orientation
  /**
   * Paid picture edits the player's settings allow (M9; default: all). Switched-off edits are
   * recorded as text only (`drawn: false`) and request no image.
   */
  draw?: DrawOptions
  /**
   * M17 (startTurn only): characters the storyteller wrote, in a dedicated call, for the overdue
   * fight or trader this turn needs (see `StartedTurn.castWanted`). Already validated; the engine
   * still clamps them like any spawned character.
   */
  cast?: OwedCast
}

/** startTurn's result: a Resolution plus what it could not stage without the storyteller (M17). */
export interface StartedTurn extends Resolution {
  /**
   * An overdue fight or trader needs a new character and `opts.cast` had none for it: ask the
   * storyteller for one and run startTurn again from the same world with `cast` set. Null when
   * nothing is needed (or it was staged).
   */
  castWanted: CastRequest | null
}

/** Result of every engine entry point. `world` is a new object; the input is never mutated. */
export interface Resolution {
  world: World
  /** Everything that happened, in order. */
  events: ResolvedEvent[]
  /** All dice rolled (also embedded in events), for the dice log. */
  rolls: DiceRoll[]
  /** One per proposed call / action, in order. */
  outcomes: CallOutcome[]
  /** The rejected subset of `outcomes`. */
  rejections: CallOutcome[]
  /** Which documents changed and need writing. */
  changed: { adventure: boolean; rooms: string[]; characters: string[] }
}

export interface RawToolCall {
  name: string
  args?: unknown
}

// ================================================================ direct player actions

export const PlayerActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('drop'), itemId: z.string().min(1) }),
  z.object({ kind: z.literal('pick_up'), itemId: z.string().min(1) }),
  z.object({ kind: z.literal('swap_slots'), from: z.int().min(0).max(HOTBAR_SIZE - 1), to: z.int().min(0).max(HOTBAR_SIZE - 1) }),
  z.object({ kind: z.literal('consume'), itemId: z.string().min(1) }),
  z.object({ kind: z.literal('combat_attack'), targetId: z.string().min(1), itemId: z.string().min(1).nullable() }),
  z.object({ kind: z.literal('combat_defend') }),
  z.object({ kind: z.literal('combat_flee') }),
  z.object({ kind: z.literal('combat_use_item'), itemId: z.string().min(1) }),
  z.object({ kind: z.literal('craft'), itemIdA: z.string().min(1), itemIdB: z.string().min(1), result: ItemProposalSchema }),
  // M21: trading (the tradeItem callable; see trade.ts).
  ...TradeActionSchema.options,
  // M22: putting on a hotbar wearable and taking off what is worn on a slot (equipment.ts).
  z.object({ kind: z.literal('equip'), itemId: z.string().min(1) }),
  z.object({ kind: z.literal('unequip'), slot: WearSlotSchema }),
])
export type PlayerAction = z.infer<typeof PlayerActionSchema>

// ================================================================ handlers

type Handler<N extends ToolName> = (ctx: Ctx, args: ToolArgs<N>) => void

/** M21: the storyteller's answer when it tries to sell or buy for a trader. */
const TRADE_IS_THE_GAMES = (name: string) =>
  `buying from and selling to ${name} happens in the game's trade panel (the player taps Trade), not in the story: have ${name} answer in character and point to their wares instead`

function text(ctx: Ctx, value: string, max: number, field: string): string {
  return clampText(value, max, field, ctx.clamp.bind(ctx))
}

function itemFromProposal(ctx: Ctx, p: ItemProposal, origin: Item['origin'], prefix: string): Item {
  let keyId: string | null = null
  if (p.unlocksExitId) {
    const roomId = p.unlocksRoomId ?? ctx.adv.currentRoomId
    const exit = ctx.world.rooms[roomId]?.exits.find((e) => e.id === slugify(p.unlocksExitId!, 40))
    if (exit?.keyId) keyId = exit.keyId
    else ctx.clamp(`${prefix}unlocksExitId`, p.unlocksExitId, null, 'no locked exit with that id')
  }
  return clampItem(
    p,
    { id: ctx.nextId('item', p.name || 'item'), act: ctx.adv.act, turn: ctx.adv.turn, origin, keyId, prefix },
    ctx.clamp.bind(ctx),
  )
}

function noCombat(ctx: Ctx, what: string): void {
  if (ctx.adv.combat) reject('in_combat', `cannot ${what} during combat`)
}

function unlockExit(ctx: Ctx, exitId: string, itemId: string | null): void {
  const room = currentRoom(ctx.world)
  const exit = room.exits.find((e) => e.id === exitId)
  if (!exit || !exit.locked) return
  exit.locked = false
  // Unlock the matching exit on the other side too.
  const other = exit.targetRoomId ? ctx.world.rooms[exit.targetRoomId]?.exits.find((e) => e.targetRoomId === room.id) : undefined
  if (other) other.locked = false
  ctx.emit({ type: 'exit_unlocked', summary: `The way ${exit.id} (${exit.label}) is now open.`, roomId: room.id, exitId: exit.id, itemId })
}

function requireExit(ctx: Ctx, exitId: string) {
  const id = slugify(exitId, 40)
  const exit = currentRoom(ctx.world).exits.find((e) => e.id === id)
  if (!exit) reject('not_found', `no exit "${exitId}" here; exits: ${currentRoom(ctx.world).exits.map((e) => e.id).join(', ') || 'none'}`)
  return exit
}

interface CheckInput {
  intent: string
  stat: StatName
  difficulty: keyof typeof SKILL_DCS
  item: Item | null
  helpfulTags: ItemTag[]
  hinderingTags: ItemTag[]
}

function skillCheck(ctx: Ctx, input: CheckInput): { success: boolean; margin: number } {
  // M11 stall counter: stuck on the main quest for a while, checks get one step easier.
  const difficulty = easedDifficulty(ctx.adv, input.difficulty)
  if (difficulty !== input.difficulty) ctx.clamp('difficulty', input.difficulty, difficulty, 'eased: the player has been stuck on the main quest')
  input = { ...input, difficulty }
  const dc = SKILL_DCS[input.difficulty]
  // M22: with what the player wears.
  const statValue = effectiveStats(ctx.adv.player)[input.stat]
  const modifiers: { source: string; value: number }[] = [{ source: input.stat, value: statValue }]
  if (input.item) {
    const has = new Set(input.item.tags)
    const helpful = input.helpfulTags.filter((t) => has.has(t))
    const hindering = input.hinderingTags.filter((t) => has.has(t))
    if (helpful.length) {
      modifiers.push({ source: `${input.item.name}: ${helpful.join(', ')}`, value: Math.min(SKILL.maxTagBonus, helpful.length * SKILL.tagBonus) })
    } else if (input.helpfulTags.length) {
      modifiers.push({ source: `${input.item.name} is improvised (lacks ${input.helpfulTags.join('/')})`, value: -SKILL.improvisedPenalty })
    }
    if (hindering.length) modifiers.push({ source: `${input.item.name}: ${hindering.join(', ')}`, value: -hindering.length * SKILL.tagPenalty })
  }
  const modifier = modifiers.reduce((a, m) => a + m.value, 0)
  const roll = rollD20(ctx.rng, {
    purpose: 'skill',
    actorId: PLAYER_ID,
    label: `${input.stat} check: ${input.intent}`.slice(0, 120),
    modifier,
    target: dc,
  })
  const success = roll.success === true
  const margin = roll.total - dc
  if (success) ctx.adv.checkSucceededTurn = ctx.adv.turn
  ctx.emit({
    type: 'skill_check',
    summary: `${ctx.adv.player.name} tries to ${input.intent}${input.item ? ` with ${input.item.name}` : ''}: ${roll.dice[0]}${modifier >= 0 ? '+' : ''}${modifier} = ${roll.total} vs DC ${dc} (${input.difficulty}) — ${success ? 'success' : 'failure'}${roll.critical ? ` (natural ${roll.dice[0]})` : ''}.`,
    intent: input.intent,
    stat: input.stat,
    difficulty: input.difficulty,
    dc,
    itemId: input.item?.id ?? null,
    modifiers,
    roll,
    success,
    margin,
  })
  const deltas = rulesFor(ctx.adv).pacing.deltas
  ctx.addTension(success ? deltas.skillSuccess : deltas.skillFailure, success ? 'skill success' : 'skill failure')
  return { success, margin }
}

function failureDamage(ctx: Ctx, requested: number | undefined, cause: string): void {
  if (requested === undefined || requested <= 0) return
  const max = budgetFor(ctx.adv.act).envDamageMax
  const amount = clampInt(requested, 0, max)
  if (amount !== requested) ctx.clamp('failureDamage', requested, amount, `act ${ctx.adv.act} max ${max}`)
  if (amount > 0) damagePlayer(ctx, amount, cause, null)
}

const HANDLERS: { [N in ToolName]: Handler<N> } = {
  move(ctx, { exitId }) {
    noCombat(ctx, 'leave (try fleeing)')
    const exit = requireExit(ctx, exitId)
    if (!exit.targetRoomId) reject('illegal_move', `exit "${exit.id}" is unexplored; create_room from it first`)
    if (exit.locked) reject('illegal_move', `exit "${exit.id}" is locked`)
    if (!ctx.world.rooms[exit.targetRoomId]) reject('not_found', `room "${exit.targetRoomId}" is not loaded`)
    enterRoom(ctx, exit.targetRoomId, exit.id)
  },

  create_room(ctx, args) {
    if (Object.keys(ctx.world.rooms).length >= MAX_ROOMS) reject('capacity', `the world already has ${MAX_ROOMS} rooms`)
    const here = currentRoom(ctx.world)
    const exit = requireExit(ctx, args.fromExitId)
    if (exit.targetRoomId) reject('illegal_move', `exit "${exit.id}" already leads to ${exit.targetRoomId}`)
    const id = ctx.nextId('room', args.name || 'room')
    const backId = slugify(args.returnExitId ?? oppositeExitId(exit.id), 40)
    const room = buildRoom(
      args,
      {
        id,
        act: ctx.adv.act,
        turn: ctx.adv.turn,
        back: { id: backId, label: args.returnExitLabel?.slice(0, 80) || `Back to ${here.name}`, targetRoomId: here.id },
        orientation: ctx.orientation,
        newItemId: (n) => ctx.nextId('item', n),
      },
      ctx.clamp.bind(ctx),
    )
    exit.targetRoomId = id
    ctx.world.rooms[id] = room
    ctx.emit({ type: 'room_created', summary: `New place behind ${exit.id}: ${room.name}.`, roomId: id, name: room.name, fromRoomId: here.id, exitId: exit.id })
    // Only the orientation in use is painted now; the other is generated lazily.
    for (const request of initBackgroundVariant(room, ctx.orientation, ctx.adv.artStyle)) {
      ctx.emit({ type: 'image_requested', summary: `Paint background for ${room.name}.`, request })
    }
    for (const it of room.groundItems) {
      ctx.emit({
        type: 'image_requested',
        summary: `Draw icon for ${it.name}.`,
        request: { kind: 'item_icon', target: { owner: 'item', ownerId: it.id, slot: 'icon', key: null, orientation: null }, prompt: it.sprite.prompt, artStyle: ctx.adv.artStyle, parent: null, transparent: true, aspectRatio: '1:1' },
      })
    }
  },

  spawn_character(ctx, args) {
    const room = currentRoom(ctx.world)
    const preferred = args.slotId ? room.slots.find((s) => s.id === args.slotId && !s.characterId) : undefined
    const slot = preferred ?? room.slots.find((s) => !s.characterId)
    if (!slot) reject('capacity', `${room.name} has no free character slot (${room.slots.length})`)
    if (args.slotId && !preferred) ctx.clamp('slotId', args.slotId, slot.id, 'slot taken or unknown')
    let role = args.role
    if (role === 'boss' && ctx.adv.act < BOSS_MIN_ACT) {
      ctx.clamp('role', 'boss', 'enemy', `bosses appear from act ${BOSS_MIN_ACT}`)
      role = 'enemy'
    }
    const sink = ctx.clamp.bind(ctx)
    const stats = clampStats(args.stats, ctx.adv.act, role, sink)
    let trust: number
    if (args.hostile) {
      trust = Math.min(clampInt(args.trust ?? TRUST.hostileStartMax, TRUST.min, TRUST.max), TRUST.hostileStartMax)
    } else {
      trust = clampInt(args.trust ?? 0, TRUST.spawnMin, TRUST.spawnMax)
    }
    if (args.trust !== undefined && trust !== args.trust) ctx.clamp('trust', args.trust, trust, args.hostile ? 'hostile characters start distrustful' : `starting trust ${TRUST.spawnMin}..${TRUST.spawnMax}`)
    const inv = args.inventory ?? []
    if (inv.length > MAX_ITEMS_PER_PROPOSAL) ctx.clamp('inventory', inv.length, MAX_ITEMS_PER_PROPOSAL, `max ${MAX_ITEMS_PER_PROPOSAL}`)
    const before = ctx.clamps.length
    const id = ctx.nextId('char', args.name || 'someone')
    const c: Character = {
      id,
      name: text(ctx, args.name || 'Stranger', TEXT_LIMITS.name, 'name') || 'Stranger',
      description: text(ctx, args.description, TEXT_LIMITS.description, 'description'),
      role,
      attributes: {
        species: text(ctx, args.species, 60, 'species'),
        personality: text(ctx, args.personality, 200, 'personality'),
        goal: text(ctx, args.goal, 200, 'goal'),
      },
      stats,
      trust,
      hostile: args.hostile,
      status: 'active',
      roomId: room.id,
      slotId: slot.id,
      inventory: inv.slice(0, MAX_ITEMS_PER_PROPOSAL).map((p, i) => itemFromProposal(ctx, p, 'character', `inventory[${i}].`)),
      memory: '',
      notes: [],
      sprite: { prompt: text(ctx, args.spritePrompt || args.description, TEXT_LIMITS.prompt, 'spritePrompt'), assetId: null, variants: [], activeVariant: null },
      voice: { ttsVoice: null, style: text(ctx, args.voiceStyle ?? '', 120, 'voiceStyle') },
      themeSongUrl: null,
      themeId: null,
      createdTurn: ctx.adv.turn,
      clamped: false,
    }
    c.clamped = ctx.clamps.length > before || ctx.clamps.some((cl) => cl.field.startsWith('stats.'))
    // A stable TTS voice that suits them (M8), chosen once here and never re-rolled.
    c.voice.ttsVoice = pickVoice({ name: c.name, description: c.description, voiceStyle: c.voice.style, personality: c.attributes.personality, species: c.attributes.species, spritePrompt: c.sprite.prompt })
    slot.characterId = id
    ctx.world.characters[id] = c
    ctx.emit({
      type: 'character_spawned',
      summary: `${c.name} appears${c.hostile ? ', hostile' : ''} (${c.stats.hp} HP).`,
      characterId: id,
      name: c.name,
      roomId: room.id,
      slotId: slot.id,
      hostile: c.hostile,
      role,
    })
    ctx.emit({ type: 'image_requested', summary: `Draw sprite for ${c.name}.`, request: spriteRequest(c, ctx.adv.artStyle) })
    if (c.hostile && ctx.adv.combat && !joinCombat(ctx, c)) {
      ctx.clamp('combat', 'join', 'waits', `at most ${MAX_ENEMIES_IN_COMBAT} enemies fight at once`)
    }
  },

  dismiss_character(ctx, { characterId, reason }) {
    const c = requirePresent(ctx, characterId)
    const needed = neededCharacters(ctx.adv).get(c.id)
    if (needed) reject('not_allowed', `${c.name} is needed for the quest "${needed}" and cannot leave the story yet`)
    departCharacter(ctx, c, text(ctx, reason, TEXT_LIMITS.reason, 'reason'))
  },

  speak(ctx, { characterId, line, emotion, toCharacterId }) {
    const c = requirePresent(ctx, characterId)
    const fx = trustEffects(c.trust, c.hostile)
    const said = spokenWords(text(ctx, line, TEXT_LIMITS.line, 'line'))
    if (!said) reject('invalid_args', 'the line is empty')
    let to: Character | null = null
    if (toCharacterId && toCharacterId !== PLAYER_ID) {
      const target = findCharacter(ctx, toCharacterId)
      if (target && target.id !== c.id && target.status === 'active' && target.roomId === ctx.adv.currentRoomId) to = target
      else ctx.clamp('toCharacterId', toCharacterId, PLAYER_ID, 'not a present character; spoken to the player')
    }
    ctx.emit({
      type: 'character_spoke',
      summary: `${c.name}${to ? ` (to ${to.name})` : ''}${emotion ? ` (${emotion})` : ''}: "${said}"`,
      characterId: c.id,
      name: c.name,
      line: said,
      emotion: emotion ? emotion.slice(0, 40) : null,
      toneHint: fx.toneHint,
      to: to ? to.id : PLAYER_ID,
      toName: to ? to.name : null,
    })
  },

  update_character_memory(ctx, { characterId, summary }) {
    const c = requireCharacter(ctx, characterId)
    c.memory = text(ctx, summary, TEXT_LIMITS.memory, 'summary').trim()
    // The new summary supersedes the encounter notes it was written from.
    c.notes = []
    ctx.emit({ type: 'memory_updated', summary: `${c.name} will remember this.`, characterId: c.id })
  },

  give_item(ctx, args) {
    if (!!args.itemId === !!args.newItem) reject('invalid_args', 'give exactly one of itemId or newItem')
    const giver = args.fromCharacterId ? requirePresent(ctx, args.fromCharacterId) : null
    let item: Item
    let from: 'new' | 'ground' | 'character'
    if (args.itemId) {
      const list = giver ? giver.inventory : currentRoom(ctx.world).groundItems
      const idx = list.findIndex((it) => it.id === args.itemId)
      if (idx < 0) {
        if (!giver && hotbarIndexOf(ctx.world, args.itemId) >= 0) reject('not_allowed', `"${args.itemId}" is already in the player's hotbar`)
        reject('not_found', `"${args.itemId}" is not ${giver ? `carried by ${giver.name}` : 'on the ground here'}`)
      }
      // M21: a trader's wares are bought in the game's trade panel, never handed over in the story
      // (that would be a sale without the price). A gift from a trader is a newItem.
      if (giver && isTrader(giver) && !giver.hostile) reject('not_allowed', TRADE_IS_THE_GAMES(giver.name))
      // M20: picking something up off the ground is all or nothing: with no free hotbar slot it stays
      // where it lies (no "take it and drop it again" that looks like a gift but changes nothing).
      if (!giver && firstFreeSlot(ctx.world) < 0) reject('capacity', HANDS_FULL)
      item = list.splice(idx, 1)[0]!
      from = giver ? 'character' : 'ground'
    } else {
      item = itemFromProposal(ctx, args.newItem!, giver ? 'character' : 'world', 'newItem.')
      from = 'new'
    }
    giveToPlayer(ctx, item, from, giver?.id ?? null, 0)
  },

  take_item(ctx, args) {
    const { item, slot } = requireHotbarItem(ctx, args.itemId)
    const receiver = args.toCharacterId ? requirePresent(ctx, args.toCharacterId) : null
    if (receiver && receiver.inventory.length >= MAX_CHARACTER_INVENTORY) reject('capacity', `${receiver.name} cannot carry more`)
    // M21: selling goes through the trade panel. Handing a trader something is allowed only as a
    // quest delivery to them (otherwise it would be a sale without the payment).
    if (receiver && isTrader(receiver) && !receiver.hostile && !protectedItems(ctx.adv).get(item.id)?.deliverTo.includes(receiver.id)) {
      reject('not_allowed', TRADE_IS_THE_GAMES(receiver.name))
    }
    removeFromHotbar(ctx, slot, 'taken', receiver?.id ?? null, 0)
    if (receiver) receiver.inventory.push(item)
  },

  use_item(ctx, args) {
    const { item, slot } = requireHotbarItem(ctx, args.itemId)
    if (args.targetCharacterId) requirePresent(ctx, args.targetCharacterId)
    const run = () => {
      // Healing consumables just work.
      if (item.attributes.heal > 0 && !args.targetCharacterId && !args.targetExitId) {
        applyHealingItem(ctx, item, slot)
        return
      }
      // Keys open their exit without a roll.
      const exit = args.targetExitId ? requireExit(ctx, args.targetExitId) : undefined
      const keyExit =
        item.attributes.keyId !== null
          ? currentRoom(ctx.world).exits.find((e) => e.locked && e.keyId === item.attributes.keyId && (!exit || e.id === exit.id))
          : undefined
      // An item with limited uses (consumables, single-use items: M12) loses one on every use; an
      // item an open quest step needs is used without being spent (spendUse).
      const spends = item.attributes.uses !== null && !isItemProtected(ctx.adv, item.id)
      const usesLeft = spends ? item.attributes.uses! - 1 : item.attributes.uses
      if (keyExit) {
        ctx.emit({ type: 'item_used', summary: `${ctx.adv.player.name} uses ${item.name}.`, itemId: item.id, itemName: item.name, effect: 'unlock', usesLeft })
        unlockExit(ctx, keyExit.id, item.id)
        // A single-use key stays in its lock.
        if (spends) spendUse(ctx, slot)
        return
      }
      const { success, margin } = skillCheck(ctx, {
        intent: text(ctx, args.intent, TEXT_LIMITS.reason, 'intent'),
        stat: args.stat,
        difficulty: args.difficulty,
        item,
        helpfulTags: args.helpfulTags ?? [],
        hinderingTags: args.hinderingTags ?? [],
      })
      ctx.emit({ type: 'item_used', summary: `${ctx.adv.player.name} uses ${item.name}.`, itemId: item.id, itemName: item.name, effect: 'check', usesLeft })
      if (success && exit?.locked) unlockExit(ctx, exit.id, item.id)
      if (!success) {
        failureDamage(ctx, args.failureDamage, `a failed attempt to ${args.intent}`)
        if (ctx.halted) return
      }
      // An item a quest step needs (M11) neither breaks nor is used up here.
      const kept = isItemProtected(ctx.adv, item.id)
      if (!success && item.tags.includes('fragile') && margin <= -SKILL.fragileBreakMargin) {
        const idx = ctx.adv.player.hotbar.findIndex((it) => it?.id === item.id)
        if (idx >= 0 && !kept) removeFromHotbar(ctx, idx, 'broken')
      } else if (spends && !kept) {
        const idx = ctx.adv.player.hotbar.findIndex((it) => it?.id === item.id)
        if (idx >= 0) spendUse(ctx, idx)
      }
    }
    if (ctx.adv.combat) playerCombatTurn(ctx, run)
    else run()
  },

  skill_check(ctx, args) {
    const exit = args.targetExitId ? requireExit(ctx, args.targetExitId) : undefined
    const run = () => {
      const { success } = skillCheck(ctx, {
        intent: text(ctx, args.intent, TEXT_LIMITS.reason, 'intent'),
        stat: args.stat,
        difficulty: args.difficulty,
        item: null,
        helpfulTags: [],
        hinderingTags: [],
      })
      if (success && exit?.locked) unlockExit(ctx, exit.id, null)
      if (!success) failureDamage(ctx, args.failureDamage, `a failed attempt to ${args.intent}`)
    }
    if (ctx.adv.combat) playerCombatTurn(ctx, run)
    else run()
  },

  craft_item(ctx, args) {
    craft(ctx, args.itemIdA, args.itemIdB, args.result)
  },

  attack(ctx, { attackerId, targetId, itemId }) {
    if (attackerId === PLAYER_ID) {
      if (targetId === PLAYER_ID) reject('invalid_args', 'the player cannot attack themself')
      const target = requirePresent(ctx, targetId)
      if (ctx.adv.combat) {
        applyCombatAction(ctx, { kind: 'attack', targetId: target.id, itemId: itemId ?? null })
        return
      }
      // Outside combat the player strikes first, then initiative decides the rest.
      const weapon = playerWeapon(ctx, itemId ?? null)
      ctx.combatActionTaken = true
      makeHostile(ctx, target, 'attacked by the player')
      playerAttacks(ctx, target, weapon)
      if (ctx.halted) return
      startCombat(ctx, PLAYER_ID, target.status === 'active' ? [target.id] : [])
      // Felled by the first blow: no fight started, but the danger was met (M13 encounter budget).
      if (!ctx.adv.combat && target.status !== 'active') recordEncounter(ctx, 'story')
      return
    }
    if (targetId !== PLAYER_ID) reject('not_allowed', 'characters may only attack the player')
    const attacker = requirePresent(ctx, attackerId)
    if (ctx.adv.combat) reject('in_combat', 'enemy turns during combat are resolved by the engine')
    makeHostile(ctx, attacker, 'attacked the player')
    startCombat(ctx, attacker.id, [attacker.id])
  },

  damage(ctx, { targetId, amount, cause }) {
    if (amount <= 0) reject('invalid_args', 'damage must be positive')
    const max = budgetFor(ctx.adv.act).envDamageMax
    const applied = clampInt(amount, 1, max)
    if (applied !== amount) ctx.clamp('amount', amount, applied, `act ${ctx.adv.act} max ${max}`)
    const why = text(ctx, cause, 200, 'cause')
    if (targetId === PLAYER_ID) {
      damagePlayer(ctx, applied, why, null)
      return
    }
    const c = requirePresent(ctx, targetId)
    // M11: the story cannot kill someone a quest needs (only the player's own fight can).
    const needed = neededCharacters(ctx.adv).get(c.id)
    let dealt = applied
    if (needed && dealt >= c.stats.hp) {
      if (c.stats.hp <= 1) reject('not_allowed', `${c.name} is needed for the quest "${needed}"; the story cannot kill them`)
      dealt = c.stats.hp - 1
      ctx.clamp('amount', applied, dealt, `${c.name} is needed for a quest and survives`)
    }
    damageCharacter(ctx, c, dealt, why, null)
  },

  heal(ctx, { targetId, amount, source }) {
    if (amount <= 0) reject('invalid_args', 'heal amount must be positive')
    const max = budgetFor(ctx.adv.act).healMax
    const applied = clampInt(amount, 1, max)
    if (applied !== amount) ctx.clamp('amount', amount, applied, `act ${ctx.adv.act} max ${max}`)
    const why = text(ctx, source, 200, 'source')
    if (targetId === PLAYER_ID) healPlayer(ctx, applied, why)
    else healCharacter(ctx, requirePresent(ctx, targetId), applied, why)
  },

  scar_room(ctx, { description, editPrompt }) {
    const room = currentRoom(ctx.world)
    if (room.background.scars.length >= MAX_SCARS_PER_ROOM) reject('capacity', `${room.name} already has ${MAX_SCARS_PER_ROOM} lasting changes`)
    // Paid-edit caps (M6): past them the change is still recorded (the story sees it in the
    // room's context) but the picture is not edited.
    const drawn = ctx.draw.scenes && scarEditsLeft(ctx.world, room.id) > 0
    if (!drawn) ctx.clamp('drawn', true, false, ctx.draw.scenes ? 'picture edit limit reached: the change is kept in the story but not drawn' : 'the player switched room picture edits off: the change is kept in the story but not drawn')
    const scar = {
      id: `scar-${room.background.scars.length + 1}`,
      description: text(ctx, description, 300, 'description'),
      editPrompt: text(ctx, editPrompt, TEXT_LIMITS.prompt, 'editPrompt'),
      createdTurn: ctx.adv.turn,
      drawn,
    }
    // Capture each generated orientation's current image before appending: the scar edits it.
    const parents = (['portrait', 'landscape'] as const).map((o) => [o, currentBackgroundTarget(room, o)] as const)
    room.background.scars.push(scar)
    ctx.emit({ type: 'room_scarred', summary: `${room.name} changes: ${scar.description}.`, roomId: room.id, scarId: scar.id, description: scar.description, drawn })
    if (!drawn) return
    for (const [o, parent] of parents) {
      if (!parent) continue // not generated yet; replayed when that orientation is first shown
      room.background.variants[o]!.scars.push({ scarId: scar.id, assetId: null })
      ctx.emit({ type: 'image_requested', summary: `Edit ${o} background of ${room.name}.`, request: scarRequest(room, scar, o, ctx.adv.artStyle, parent) })
    }
  },

  alter_character_appearance(ctx, { characterId, variantKey, description, editPrompt }) {
    const c = requirePresent(ctx, characterId)
    const key = slugify(variantKey, 40)
    const what = text(ctx, description, 300, 'description')
    if (key === BASE_VARIANT_KEY) {
      restoreBaseSprite(ctx, c, what)
      return
    }
    addVariant(ctx, c, key, what, text(ctx, editPrompt, TEXT_LIMITS.prompt, 'editPrompt'))
  },

  make_peace(ctx, { characterId, reason }) {
    makePeace(ctx, requirePresent(ctx, characterId), text(ctx, reason, TEXT_LIMITS.reason, 'reason'))
  },

  defend(ctx) {
    applyCombatAction(ctx, { kind: 'defend' })
  },

  flee(ctx) {
    applyCombatAction(ctx, { kind: 'flee' })
  },

  adjust_trust(ctx, { characterId, delta, reason }) {
    const c = requireCharacter(ctx, characterId)
    if (c.status === 'departed') reject('not_present', `${c.name} has left the story`)
    const before = c.trust
    const { after, cappedDelta } = applyTrustDelta(before, delta)
    if (cappedDelta !== Math.round(delta)) ctx.clamp('delta', delta, cappedDelta, `max ±${TRUST.maxDeltaPerCall} per call`)
    c.trust = after
    const why = text(ctx, reason, TEXT_LIMITS.reason, 'reason')
    ctx.emit({
      type: 'trust_changed',
      summary: trustChangeSummary(c.name, before, after, why),
      characterId: c.id,
      before,
      after,
      requested: Math.round(delta),
      tierBefore: trustTier(before),
      tierAfter: trustTier(after),
      reason: why,
    })
  },

  adjust_tension(ctx, { delta, reason }) {
    const max = rulesFor(ctx.adv).pacing.adjustTensionMax
    const applied = clampInt(delta, -max, max)
    if (applied !== delta) ctx.clamp('delta', delta, applied, `max ±${max} per call`)
    ctx.addTension(applied, text(ctx, reason, TEXT_LIMITS.reason, 'reason'))
  },

  advance_act(ctx, { reason }) {
    advanceAct(ctx, text(ctx, reason, TEXT_LIMITS.reason, 'reason'), false)
  },

  propose_objective(ctx, args) {
    acceptProposal(ctx, args)
  },

  improve_player(ctx, args) {
    improvePlayer(ctx, args)
  },

  reject_input() {
    // The turn pipeline answers reject_input before the engine sees any call of that reply (the
    // whole turn is then discarded). Reaching the engine means a caller skipped that step.
    reject('not_allowed', 'reject_input is decided by the turn pipeline, not applied as a change')
  },

  end_adventure(ctx, { outcome, summary }) {
    if (ctx.adv.combat) reject('in_combat', 'finish the fight before ending the story')
    const check = checkEnd(ctx.adv)
    if (!check.ok) reject('too_early', check.reason)
    // M11: a victory needs the main quest complete.
    const block = outcome === 'victory' ? victoryBlock(ctx.adv) : null
    if (block) reject('not_allowed', block)
    endAdventure(ctx, outcome, text(ctx, summary, TEXT_LIMITS.summary, 'summary'))
  },
}

function craft(ctx: Ctx, idA: string, idB: string, result: ItemProposal): void {
  if (idA === idB) reject('invalid_args', 'combine two different items')
  noCombat(ctx, 'craft')
  const a = requireHotbarItem(ctx, idA)
  const b = requireHotbarItem(ctx, idB)
  const item = itemFromProposal(ctx, result, 'crafted', 'result.')
  removeFromHotbar(ctx, a.slot, 'crafted')
  removeFromHotbar(ctx, b.slot, 'crafted')
  const slot = Math.min(a.slot, b.slot)
  ctx.adv.player.hotbar[slot] = item
  ctx.emit({
    type: 'item_crafted',
    summary: `${ctx.adv.player.name} combines ${a.item.name} and ${b.item.name} into ${item.name}.`,
    inputIds: [a.item.id, b.item.id],
    inputNames: [a.item.name, b.item.name],
    item,
    pairKey: recipePairKey(a.item.name, b.item.name),
  })
  ctx.emit({
    type: 'image_requested',
    summary: `Draw icon for ${item.name}.`,
    request: { kind: 'item_icon', target: { owner: 'item', ownerId: item.id, slot: 'icon', key: null, orientation: null }, prompt: item.sprite.prompt, artStyle: ctx.adv.artStyle, parent: null, transparent: true, aspectRatio: '1:1' },
  })
}

function applyPlayerActionTo(ctx: Ctx, action: PlayerAction): void {
  switch (action.kind) {
    case 'drop': {
      const { slot } = requireHotbarItem(ctx, action.itemId)
      const room = currentRoom(ctx.world)
      if (room.groundItems.length >= MAX_GROUND_ITEMS) reject('capacity', 'there is no room on the ground here')
      const item = removeFromHotbar(ctx, slot, 'dropped')
      room.groundItems.push(item)
      return
    }
    case 'pick_up': {
      const room = currentRoom(ctx.world)
      const idx = room.groundItems.findIndex((it) => it.id === action.itemId)
      if (idx < 0) {
        if (hotbarIndexOf(ctx.world, action.itemId) >= 0) reject('not_allowed', 'you are already carrying that')
        reject('not_found', `"${action.itemId}" is not on the ground here`)
      }
      if (firstFreeSlot(ctx.world) < 0) reject('capacity', HANDS_FULL)
      const [item] = room.groundItems.splice(idx, 1)
      giveToPlayer(ctx, item!, 'ground', null, 0)
      return
    }
    case 'swap_slots': {
      const bar = ctx.adv.player.hotbar
      const a = bar[action.from] ?? null
      bar[action.from] = bar[action.to] ?? null
      bar[action.to] = a
      ctx.emit({ type: 'hotbar_rearranged', summary: `Hotbar slots ${action.from} and ${action.to} swapped.`, from: action.from, to: action.to })
      return
    }
    case 'consume': {
      const { item, slot } = requireHotbarItem(ctx, action.itemId)
      if (item.attributes.heal <= 0) reject('not_allowed', `${item.name} cannot be consumed`)
      if (ctx.adv.combat) playerCombatTurn(ctx, () => applyHealingItem(ctx, item, slot))
      else applyHealingItem(ctx, item, slot)
      return
    }
    case 'craft':
      craft(ctx, action.itemIdA, action.itemIdB, action.result)
      return
    case 'buy':
      buyFrom(ctx, action.traderId, action.itemId)
      return
    case 'sell':
      sellTo(ctx, action.traderId, action.itemId)
      return
    case 'equip':
      equipItem(ctx, action.itemId)
      return
    case 'unequip':
      unequipSlot(ctx, action.slot)
      return
    default: {
      const map: Record<string, CombatAction['kind']> = {
        combat_attack: 'attack',
        combat_defend: 'defend',
        combat_flee: 'flee',
        combat_use_item: 'use_item',
      }
      applyCombatAction(ctx, { ...action, kind: map[action.kind]! } as CombatAction)
    }
  }
}

// ================================================================ the player's numbers (M12)

const GROWTH_WORDS: Record<ToolArgs<'improve_player'>['stat'], string> = { might: 'might', agility: 'agility', wits: 'wits', maxHp: 'max health' }

/**
 * improve_player: the story earned the player a lasting gain (training, a hard-won victory, a boon).
 * The engine decides how much (GROWTH.statStep / maxHpStep), how often (GROWTH.perAct per act, at
 * least GROWTH.minTurnsBetween turns apart) and how high (the act's caps); it needs a reason from
 * the story and is never part of a fight. A max-health gain raises current health by the same.
 */
function improvePlayer(ctx: Ctx, args: ToolArgs<'improve_player'>): void {
  const adv = ctx.adv
  const p = adv.player
  const GROWTH = rulesFor(adv).growth
  p.growth ??= []
  const reason = text(ctx, args.reason, 200, 'reason').replace(/\s+/g, ' ').trim()
  if (reason.length < 3) reject('invalid_args', 'growth needs a reason from the story (what the player did or received)')
  if (adv.combat) reject('in_combat', 'growth comes after the fight, not during it')
  const thisAct = p.growth.filter((g) => g.act === adv.act)
  if (thisAct.length >= GROWTH.perAct[adv.act]) reject('capacity', `the player has already grown ${thisAct.length === 1 ? 'once' : `${thisAct.length} times`} in this act`)
  const last = p.growth.at(-1)
  if (last && adv.turn - last.turn < GROWTH.minTurnsBetween) reject('too_early', `the player grew at turn ${last.turn}; growth may come again from turn ${last.turn + GROWTH.minTurnsBetween}`)
  const hp = args.stat === 'maxHp'
  const step = hp ? GROWTH.maxHpStep : GROWTH.statStep
  const requested = args.amount ?? step
  let amount = clampInt(requested, 1, step)
  if (amount !== requested) ctx.clamp('amount', requested, amount, `at most ${step} per growth`)
  const cap = hp ? GROWTH.maxHpCap[adv.act] : GROWTH.statCap[adv.act]
  // The caps are on the player's own numbers (M22: what they wear does not count against them).
  const current = hp ? p.stats.maxHp : p.stats[args.stat]
  if (current >= cap) reject('capacity', `${GROWTH_WORDS[args.stat]} is already as high as act ${adv.act} allows (${cap}); choose another stat or wait for a later act`)
  if (current + amount > cap) {
    ctx.clamp('amount', amount, cap - current, `act ${adv.act} cap ${cap}`)
    amount = cap - current
  }
  setPlayerStat(ctx, args.stat, readPlayerStat(ctx, args.stat) + amount, reason, 'growth')
  if (hp) setPlayerStat(ctx, 'hp', p.stats.hp + amount, reason, 'growth')
  p.growth.push({ turn: adv.turn, act: adv.act, stat: args.stat, amount, reason })
}

function playerNumbers(ctx: Ctx): Record<PlayerStat, number> {
  return Object.fromEntries(PLAYER_STATS.map((s) => [s, readPlayerStat(ctx, s)])) as Record<PlayerStat, number>
}

/**
 * The engine's guarantee (M12): after every call, each change to the player's health, max health,
 * gold or a stat must be matched by player_changed events emitted during that call. Every engine
 * path announces its changes (effects.ts setPlayerStat), so this never fires; it is the safety net.
 * Max health and stats may only move through growth or an item's stated effect, so an unannounced
 * change there is undone. An unannounced health or gold change is kept but announced, so the
 * player is never surprised (kind 'story'; tests assert it never appears).
 */
function auditPlayer(ctx: Ctx, before: Record<PlayerStat, number>, fromEvent: number): void {
  const announced = Object.fromEntries(PLAYER_STATS.map((s) => [s, 0])) as Record<PlayerStat, number>
  for (const e of ctx.events.slice(fromEvent)) if (e.type === 'player_changed') announced[e.stat] += e.delta
  for (const stat of PLAYER_STATS) {
    const now = readPlayerStat(ctx, stat)
    const expected = before[stat] + announced[stat]
    if (now === expected) continue
    if (stat === 'hp' || stat === 'gold') {
      const p = ctx.adv.player
      if (stat === 'gold') p.gold = expected
      else p.stats.hp = expected
      setPlayerStat(ctx, stat, now, 'the story', 'story')
    } else {
      // M22: the numbers are as the player has them (worn bonuses included); undo on their own number.
      ctx.adv.player.stats[stat] -= now - expected
    }
  }
}

// ================================================================ driver

function diffChanged(before: World, after: World): Resolution['changed'] {
  const changedIds = <T>(a: Record<string, T>, b: Record<string, T>) =>
    Object.keys(b)
      .filter((id) => JSON.stringify(a[id]) !== JSON.stringify(b[id]))
      .sort()
  return {
    adventure: JSON.stringify(before.adventure) !== JSON.stringify(after.adventure),
    rooms: changedIds(before.rooms, after.rooms),
    characters: changedIds(before.characters, after.characters),
  }
}

function runOne(ctx: Ctx, index: number, name: string, body: () => void, preClamps: CallOutcome['clamps'] = []): CallOutcome {
  const outcome = (status: CallOutcome['status'], code: RejectionCode | null, reason: string | null, from: number): CallOutcome => ({
    index,
    name,
    status,
    code,
    reason,
    clamps: status === 'rejected' ? [] : ctx.clamps,
    eventIndices: Array.from({ length: ctx.events.length - from }, (_, i) => from + i),
  })
  if (ctx.adv.status !== 'active') return outcome('rejected', 'adventure_over', 'the adventure has ended', ctx.events.length)
  if (ctx.halted) return outcome('rejected', ctx.halted.code, ctx.halted.reason, ctx.events.length)
  const snap = ctx.snapshot()
  const playerBefore = playerNumbers(ctx)
  ctx.clamps = [...preClamps]
  try {
    body()
    // M21: no gaps in the hotbar. Whatever left it this call (used up, dropped, sold, given away,
    // combined, broken), the items to its right move left; new items then go to the first free slot.
    ctx.adv.player.hotbar = compactHotbar(ctx.adv.player.hotbar)
    // M11: objectives are checked against the world after every call (the only place they progress).
    updateObjectives(ctx)
    // M12: no change to the player's numbers without a notice naming its cause.
    auditPlayer(ctx, playerBefore, snap.events)
    ctx.flushTension()
    return outcome(ctx.clamps.length ? 'clamped' : 'accepted', null, null, snap.events)
  } catch (err) {
    if (!(err instanceof RuleRejection)) throw err
    ctx.restore(snap)
    ctx.clamps = []
    return outcome('rejected', err.code, err.message, snap.events)
  }
}

/** The current room must have a background for the client's orientation; generate lazily. */
function ensureCurrentBackground(ctx: Ctx): void {
  const room = ctx.world.rooms[ctx.adv.currentRoomId]
  if (!room) return
  for (const request of initBackgroundVariant(room, ctx.orientation, ctx.adv.artStyle)) {
    ctx.emit({ type: 'image_requested', summary: `Paint ${ctx.orientation} background for ${room.name}.`, request })
  }
}

function finish(input: World, ctx: Ctx, outcomes: CallOutcome[]): Resolution {
  ensureCurrentBackground(ctx)
  const world = ctx.finish()
  return {
    world,
    events: ctx.events,
    rolls: ctx.rolls,
    outcomes,
    rejections: outcomes.filter((o) => o.status === 'rejected'),
    changed: diffChanged(input, world),
  }
}

/**
 * Apply the orchestrator's proposed tool calls in order. Each call is validated (zod), then
 * accepted, clamped or rejected by the rules; a rejected call has no effect. Calls after the
 * player dies or the story ends are rejected as superseded. Pure: returns a new world.
 */
export function applyToolCalls(world: World, calls: readonly RawToolCall[], opts: EngineOptions): Resolution {
  const ctx = new Ctx(world, opts.orientation, opts.draw)
  const outcomes = calls.map((raw, index) => {
    const parsed = parseToolCall(raw)
    if (!parsed.ok) {
      return {
        index,
        name: raw.name,
        status: 'rejected' as const,
        code: (parsed.reason.startsWith('unknown tool') ? 'unknown_tool' : 'invalid_args') as RejectionCode,
        reason: parsed.reason,
        clamps: [],
        eventIndices: [],
      }
    }
    const call: ToolCall = parsed.call
    const pre = parsed.droppedTags.map((t) => ({ field: 'tags', requested: t, applied: null, reason: 'unknown tag dropped' }))
    return runOne(ctx, index, call.name, () => (HANDLERS[call.name] as Handler<typeof call.name>)(ctx, call.args as never), pre)
  })
  return finish(world, ctx, outcomes)
}

/**
 * Pass the player's combat turn (M6): the pipeline calls this when a story turn during a fight
 * made no combat action, so the enemies still act. A no-op resolution outside the player's turn.
 */
export function applyCombatPass(world: World, opts: EngineOptions): Resolution {
  const ctx = new Ctx(world, opts.orientation, opts.draw)
  const outcome = runOne(ctx, 0, 'combat_pass', () => passCombatTurn(ctx))
  return finish(world, ctx, [outcome])
}

/** Apply one direct player action (drop, pick up, swap, consume, craft, combat choice). */
export function applyPlayerAction(world: World, action: PlayerAction, opts: EngineOptions): Resolution {
  const ctx = new Ctx(world, opts.orientation, opts.draw)
  const parsed = PlayerActionSchema.safeParse(action)
  const outcome = parsed.success
    ? runOne(ctx, 0, action.kind, () => applyPlayerActionTo(ctx, parsed.data))
    : { index: 0, name: String((action as { kind?: unknown }).kind), status: 'rejected' as const, code: 'invalid_args' as const, reason: parsed.error.issues[0]?.message ?? 'invalid action', clamps: [], eventIndices: [] }
  return finish(world, ctx, [outcome])
}

/**
 * A speech-bubble line without stage directions. The real model wrote lines like
 * "*Muttering in his sleep* ...the tide is turning... zzz..." (2026-12-06): the bubble showed the
 * asterisks and the voice would read the direction aloud. Falls back to the raw line if nothing
 * else is left.
 */
export function spokenWords(line: string): string {
  const raw = line.trim()
  const cleaned = raw
    .replace(/\*[^*\n]{1,120}\*/g, ' ')
    .replace(/\s+([,.!?…])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : raw
}

/** Reason on the tension_changed event of the automatic per-turn rise (the narrator skips it). */
export const AUTO_TENSION_REASON = 'time passes'

/**
 * Begin a story turn: increments the turn counter, adds per-turn tension and forces the next
 * act if the current one has run too long. Call before `applyToolCalls` for each player
 * input (or use `runTurn`).
 */
export function startTurn(world: World, opts: EngineOptions): StartedTurn {
  const ctx = new Ctx(world, opts.orientation, opts.draw)
  ctx.cast = opts.cast ?? null
  const outcome = runOne(ctx, 0, 'start_turn', () => {
    const PACING = rulesFor(ctx.adv).pacing
    ctx.adv.turn += 1
    ctx.emit({ type: 'turn_started', summary: `Turn ${ctx.adv.turn} (act ${ctx.adv.act}).`, turn: ctx.adv.turn, act: ctx.adv.act })
    ctx.addTension(tensionRise(PACING.tensionPerTurn, ctx.adv.turn), AUTO_TENSION_REASON)
    ctx.flushTension()
    if (ctx.adv.act < 3 && turnsInAct(ctx.adv) >= PACING.acts[ctx.adv.act].forceAfterTurns) {
      advanceAct(ctx, 'the act ran out of time', true)
    }
    placeOverdueDebts(ctx)
  })
  return { ...finish(world, ctx, [outcome]), castWanted: ctx.castWanted }
}

// ================================================================ debts (M11, M13)

/**
 * Overdue debts (debts.ts storyDebts) are placed by the engine at the start of a turn, never during
 * a fight:
 *  - a quest's thing (M11): an item on the ground here, a person in a free slot here (a foe if a
 *    step says to defeat them), a place behind a free (or newly found) way out of this room. If even
 *    that is impossible for DEBT.graceTurns more turns, the steps that need it are waived;
 *  - the trader (M13): a merchant with a few goods in a free slot here (placeTrader);
 *  - the act's next fight (M13): an ambush (stageEncounter).
 * M17: a new trader or foe is written by the storyteller (EngineOptions.cast); when none was
 * written yet the engine records what it needs (ctx.castWanted) and the debt waits.
 * At most one trader or fight per turn. Then a way onward is opened if the player has found no new
 * place for a while (openWayIfStuck). A debt never strands the player.
 */
function placeOverdueDebts(ctx: Ctx): void {
  if (ctx.adv.combat || ctx.adv.status !== 'active') return
  const clamps = ctx.clamps.length
  let staged = false
  for (const debt of storyDebts(ctx.world)) {
    if (ctx.adv.turn < debt.placeTurn || ctx.adv.combat || ctx.adv.status !== 'active' || ctx.halted) continue
    if (debt.kind !== 'objective' && staged) continue
    const snap = ctx.snapshot()
    let placed: string | null = null
    try {
      placed = debt.kind === 'objective' ? placeDebt(ctx, debt) : debt.kind === 'trader' ? placeTrader(ctx) : stageEncounter(ctx)
    } catch (err) {
      if (!(err instanceof RuleRejection)) throw err
      ctx.restore(snap)
    }
    if (debt.kind !== 'objective') {
      staged ||= !!placed
      continue
    }
    const o = liveObjective(ctx, debt.objective.id)
    if (placed && o) {
      bindRefs(ctx.world)
      emitObjective(ctx, o, 'placed', null, placed)
    } else if (ctx.adv.turn >= debt.placeTurn + rulesFor(ctx.adv).debt.graceTurns) waiveDebt(ctx, debt)
  }
  if (!ctx.adv.combat && ctx.adv.status === 'active' && !ctx.halted) openWayIfStuck(ctx)
  // Placement is bookkeeping, not the storyteller's call: its clamps are not reported.
  ctx.clamps.length = clamps
}

/** Id of the character the last spawn_character in this ctx created. */
function lastSpawnedId(ctx: Ctx): string | null {
  for (let i = ctx.events.length - 1; i >= 0; i--) {
    const e = ctx.events[i]!
    if (e.type === 'character_spawned') return e.characterId
  }
  return null
}

/**
 * The act's next fight is overdue (M13): a hostile character already here who never struck (a
 * threat that only threatened) attacks now. Otherwise someone new springs out of a free slot and
 * attacks: M17, never a stock foe. The storyteller writes them for this story and room in a
 * dedicated call (`ctx.cast.foe`); without one the engine asks for it (`ctx.castWanted`) and the
 * debt waits. Their numbers are clamped to the act budget like any spawned character and then to
 * the owed-fight ceiling (capFoeStats), so the fight stays winnable. Not while the player is below
 * three quarters of their health, on their last life or the story is wrapping up, and never where
 * a hostile character a quest needs stands (the fight would pull them in; M11 protection).
 */
function stageEncounter(ctx: Ctx): string | null {
  const adv = ctx.adv
  if (adv.turn >= rulesFor(adv).pacing.softTurnLimit) return null
  // Only a fit player is ambushed, and never on the last life: an engine fight must not end the story.
  const hp = effectiveStats(adv.player)
  if (hp.hp * 4 < hp.maxHp * 3 || adv.player.deaths >= MAX_DEATHS - 1) return null
  const needed = neededCharacters(adv)
  const here = currentRoom(ctx.world)
  // A fight pulls in every hostile here, so none may be someone a quest needs (they wait for elsewhere).
  const present = charactersInRoom(ctx.world)
  if (present.some((c) => c.hostile && needed.has(c.id))) return null
  let foe = present.find((c) => c.hostile) ?? null
  let summary = foe ? `${foe.name} attacks without warning!` : ''
  if (!foe) {
    if (!here.slots.some((s) => !s.characterId)) return null
    const written = ctx.cast?.foe
    if (!written) {
      const debt = storyDebts(ctx.world).find((d) => d.kind === 'encounter')
      ctx.castWanted ??= { kind: 'foe', encounter: nextEncounterKind(adv), act: adv.act, roomId: here.id, index: debt?.kind === 'encounter' ? debt.index : 0, of: debt?.kind === 'encounter' ? debt.of : 1 }
      return null
    }
    // Act budget first (like any spawn), then the owed-fight ceiling.
    const budgeted = clampStats(written.stats, adv.act, 'enemy', () => undefined)
    HANDLERS.spawn_character(ctx, {
      ...written,
      role: 'enemy',
      hostile: true,
      slotId: undefined,
      trust: undefined,
      inventory: undefined,
      stats: capFoeStats({ ...budgeted, damage: { count: budgeted.damage.count, sides: budgeted.damage.sides, bonus: budgeted.damage.bonus } }, adv.act),
    })
    const id = lastSpawnedId(ctx)
    foe = id ? (ctx.world.characters[id] ?? null) : null
    if (!foe) return null
    summary = `${foe.name} attacks without warning!`
  }
  ctx.emit({ type: 'story_placed', summary, what: 'encounter', roomId: here.id, characterId: foe.id, exitId: null })
  startCombat(ctx, foe.id, [foe.id], 'engine')
  return summary
}

/**
 * A trader is overdue (M13): a merchant sets up in a free slot here. M17: never a stock trader. The
 * storyteller writes one who fits this story and room in a dedicated call (`ctx.cast.trader`),
 * with wares at list prices; the engine clamps the wares to the act budget (like any spawned
 * character's inventory) and gives them modest, fixed numbers. Without one the engine asks for it
 * (`ctx.castWanted`) and the debt waits.
 */
function placeTrader(ctx: Ctx): string | null {
  const adv = ctx.adv
  const here = currentRoom(ctx.world)
  if (!here.slots.some((s) => !s.characterId)) return null
  const written = ctx.cast?.trader
  if (!written) {
    ctx.castWanted ??= { kind: 'trader', act: adv.act, roomId: here.id }
    return null
  }
  HANDLERS.spawn_character(ctx, {
    ...written,
    role: 'merchant',
    hostile: false,
    slotId: undefined,
    stats: { ...TRADER_STATS, damage: { ...TRADER_STATS.damage } },
    trust: 10,
  })
  const id = lastSpawnedId(ctx)
  if (!id) return null
  const name = ctx.world.characters[id]!.name
  const summary = `${name} has set out wares here, ready to buy and sell.`
  ctx.emit({ type: 'story_placed', summary, what: 'trader', roomId: here.id, characterId: id, exitId: null })
  return summary
}

const WAY_IDS = ['onward', 'hidden-way', 'narrow-way', 'far-door', 'old-path', 'side-passage']

/**
 * Places per act (M13): the act still needs new places, the player has found none for
 * ROOMS.openWayAfter turns, and this room offers no unexplored, unlocked way: the engine opens one
 * (no picture needed; the storyteller builds the room behind it when the player takes it).
 */
function openWayIfStuck(ctx: Ctx): void {
  const adv = ctx.adv
  const rooms = rulesFor(adv).rooms
  if (!rooms) return
  const needed = placesNeeded(adv, Object.keys(ctx.world.rooms).length)
  if (placesThisAct(adv) >= needed) return
  const lastNew = Math.max(adv.actStartedTurn, ...(adv.firstVisits ?? []).map((v) => v.turn))
  if (adv.turn - lastNew < rooms.openWayAfter) return
  const here = currentRoom(ctx.world)
  if (here.exits.length >= MAX_EXITS_PER_ROOM || here.exits.some((e) => !e.targetRoomId && !e.locked)) return
  const id = WAY_IDS.find((w) => !here.exits.some((e) => e.id === w))
  if (!id) return
  const label = 'A way onward you had not noticed before'
  here.exits.push({ id, label, targetRoomId: null, locked: false, keyId: null })
  ctx.emit({ type: 'story_placed', summary: `${label} opens up from ${here.name}.`, what: 'way', roomId: here.id, characterId: null, exitId: id })
}

function placeDebt(ctx: Ctx, debt: Debt): string | null {
  const { name } = debt.ref
  const act = ctx.adv.act
  const here = currentRoom(ctx.world)
  switch (debt.ref.kind) {
    case 'item': {
      if (here.groundItems.length >= MAX_GROUND_ITEMS) return null
      const item = clampItem(
        { name, description: 'Just what you were looking for.', class: 'misc', tags: [], spritePrompt: name },
        { id: ctx.nextId('item', name), act, turn: ctx.adv.turn, origin: 'world', keyId: null, prefix: 'placed.' },
        ctx.clamp.bind(ctx),
      )
      here.groundItems.push(item)
      ctx.emit({ type: 'image_requested', summary: `Draw icon for ${item.name}.`, request: itemIconRequest(item, ctx.adv.artStyle) })
      return `${item.name} lies here in plain sight.`
    }
    case 'character': {
      if (!here.slots.some((s) => !s.characterId)) return null
      const b = budgetFor(act).character
      HANDLERS.spawn_character(ctx, {
        name,
        description: debt.foe ? `${name}, ready for a fight.` : `${name}, who seems to have been expecting you.`,
        spritePrompt: `${name}, full figure`,
        role: debt.foe ? 'enemy' : 'npc',
        hostile: debt.foe,
        species: '',
        personality: debt.foe ? 'menacing' : 'reserved',
        goal: debt.foe ? 'stand in the way' : 'wait for the right person',
        stats: { maxHp: Math.max(4, Math.round(b.maxHp * 0.6)), might: 1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: act === 1 ? 4 : 6 } },
        trust: 0,
      })
      return `${name} is here.`
    }
    case 'room': {
      if (Object.keys(ctx.world.rooms).length >= MAX_ROOMS) return null
      let exit = here.exits.find((e) => !e.targetRoomId && !e.locked)
      if (!exit) {
        if (here.exits.length >= MAX_EXITS_PER_ROOM) return null
        let id = slugify(name, 40) || 'way'
        while (here.exits.some((e) => e.id === id)) id = `${id}-2`.slice(0, 40)
        exit = { id, label: `A way to ${name}`.slice(0, 80), targetRoomId: null, locked: false, keyId: null }
        here.exits.push(exit)
      }
      HANDLERS.create_room(ctx, {
        fromExitId: exit.id,
        name,
        description: `${name}. You have heard of this place.`,
        backgroundPrompt: `${name}, a place that fits the story so far, with no people in it`,
        // M13: never a dead end: a way on besides the way back.
        exits: [{ id: 'onward', label: 'A way onward' }],
      })
      return `A way to ${name} opens from here.`
    }
  }
}

/**
 * Close a story that ran past PACING.forceEndTurn without the storyteller ending it (M7). The
 * ending is bittersweet and names the unfinished act-3 goal; the narrator turns it into the
 * epilogue. Rejected (no change) if the adventure is already over.
 */
export function forceEnding(world: World, opts: EngineOptions): Resolution {
  const ctx = new Ctx(world, opts.orientation, opts.draw)
  const outcome = runOne(ctx, 0, 'force_ending', () => {
    const goal = ctx.adv.outline.acts[2]?.goal?.trim().replace(/[.!?]+$/, '')
    const who = ctx.adv.player.name
    const summary = goal
      ? `The tale draws to a close before the last task (${goal.toLowerCase()}) is wholly settled. ${who} walks on, changed by everything that happened.`
      : `The tale draws to a close with some threads still loose. ${who} walks on, changed by everything that happened.`
    endAdventure(ctx, 'bittersweet', summary.slice(0, TEXT_LIMITS.summary))
  })
  return finish(world, ctx, [outcome])
}

/** Merge resolutions produced one after another (events/outcomes concatenated, indices shifted). */
export function mergeResolutions(first: Resolution, second: Resolution, original: World): Resolution {
  const offset = first.events.length
  const outcomes = [
    ...first.outcomes,
    ...second.outcomes.map((o) => ({ ...o, index: o.index + first.outcomes.length, eventIndices: o.eventIndices.map((i) => i + offset) })),
  ]
  return {
    world: second.world,
    events: [...first.events, ...second.events],
    rolls: [...first.rolls, ...second.rolls],
    outcomes,
    rejections: outcomes.filter((o) => o.status === 'rejected'),
    changed: diffChanged(original, second.world),
  }
}

/** startTurn + applyToolCalls. Outcome 0 is the turn start; tool call i is outcome i + 1. */
export function runTurn(world: World, calls: readonly RawToolCall[], opts: EngineOptions): Resolution {
  const started = startTurn(world, opts)
  return mergeResolutions(started, applyToolCalls(started.world, calls, opts), world)
}

/** Compact function response for Gemini multi-step calling (M2). */
export function outcomeToFunctionResponse(outcome: CallOutcome, events: readonly ResolvedEvent[]): Record<string, unknown> {
  return {
    status: outcome.status,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    ...(outcome.clamps.length ? { clamped: outcome.clamps.map((c) => `${c.field}: ${String(c.requested)} -> ${String(c.applied)} (${c.reason})`) } : {}),
    events: outcome.eventIndices
      .map((i) => events[i])
      .filter((e): e is ResolvedEvent => !!e && e.type !== 'image_requested')
      .map((e) => e.summary),
    ...newIdsOf(outcome, events),
  }
}

function newIdsOf(outcome: CallOutcome, events: readonly ResolvedEvent[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const i of outcome.eventIndices) {
    const e = events[i]
    if (e?.type === 'room_created') out.roomId = e.roomId
    if (e?.type === 'character_spawned') out.characterId = e.characterId
    if (e?.type === 'item_received') out.itemId = e.item.id
    if (e?.type === 'item_crafted') out.itemId = e.item.id
    if (e?.type === 'objective_updated' && e.change === 'added') out.objectiveId = e.objectiveId
  }
  return out
}

