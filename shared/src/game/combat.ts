import { COMBAT, MAX_ENCOUNTER_LOG, MAX_ENEMIES_IN_COMBAT, TRUST, rulesFor } from './balance'
import { reject, type Ctx } from './context'
import { averageDamage, rollD20, rollDamage, type DiceRoll, type DiceSpec } from './dice'
import {
  activeEnemyIds,
  checkCombatOver,
  damageCharacter,
  damagePlayer,
  enterRoom,
  healPlayer,
  nameOf,
  requireHotbarItem,
  requirePresent,
  spendUse,
} from './effects'
import { guardItemRemoval } from './objectives'
import { PLAYER_ID, type Character, type Item } from './state'
import { trustChangeSummary, trustTier } from './trust'
import { effectiveStats } from './wear'
import { characterDefense, charactersInRoom, playerDefense } from './world'

/**
 * Turn-based combat. Between engine calls it is always the player's turn: whenever the player
 * acts, the engine immediately runs every enemy turn until the player is up again (or dead).
 */

export type CombatAction =
  | { kind: 'attack'; targetId: string; itemId: string | null }
  | { kind: 'defend' }
  | { kind: 'flee' }
  | { kind: 'use_item'; itemId: string }

interface Weapon {
  name: string
  itemId: string | null
  damage: DiceSpec
  attackBonus: number
  ranged: boolean
  /** Hotbar slot to spend a use from (thrown consumables). */
  spendSlot: number | null
}

function unarmed(damage: DiceSpec): Weapon {
  return { name: 'bare hands', itemId: null, damage, attackBonus: 0, ranged: false, spendSlot: null }
}

function weaponFromItem(item: Item, fallback: DiceSpec, slot: number | null): Weapon {
  if (!item.attributes.damage) {
    return { name: `${item.name} (improvised)`, itemId: item.id, damage: fallback, attackBonus: 0, ranged: false, spendSlot: null }
  }
  return {
    name: item.name,
    itemId: item.id,
    damage: item.attributes.damage,
    attackBonus: item.attributes.attackBonus,
    ranged: item.tags.includes('ranged') || (item.class === 'consumable' && item.tags.includes('throwable')),
    spendSlot: item.attributes.uses !== null ? slot : null,
  }
}

/** Best weapon an NPC carries (by average damage), else its natural attack. */
export function characterWeapon(c: Character): Weapon {
  let best: Weapon = unarmed(c.stats.damage)
  for (const it of c.inventory) {
    if (it.class === 'weapon' && it.attributes.damage && averageDamage(it.attributes.damage) + it.attributes.attackBonus > averageDamage(best.damage) + best.attackBonus) {
      best = weaponFromItem(it, c.stats.damage, null)
    }
  }
  if (best.itemId === null) best = { ...best, name: 'natural attack' }
  return best
}

function resolveAttack(
  ctx: Ctx,
  attacker: { id: string; might: number; agility: number },
  target: { id: string; defense: number },
  weapon: Weapon,
): { hit: boolean; damage: number } {
  const stat = weapon.ranged ? attacker.agility : attacker.might
  const modifiers = [
    { source: weapon.ranged ? 'agility' : 'might', value: stat },
    { source: weapon.name, value: weapon.attackBonus },
  ].filter((m) => m.value !== 0)
  const roll: DiceRoll = rollD20(ctx.rng, {
    purpose: 'attack',
    actorId: attacker.id,
    label: `${nameOf(ctx, attacker.id)} attacks ${nameOf(ctx, target.id)} with ${weapon.name}`,
    modifier: stat + weapon.attackBonus,
    target: target.defense,
  })
  const hit = roll.success === true
  const critical = roll.critical === 'success'
  let damageRoll: DiceRoll | null = null
  if (hit) {
    damageRoll = rollDamage(ctx.rng, weapon.damage, {
      actorId: attacker.id,
      label: `${weapon.name} damage`,
      extraModifier: weapon.ranged ? 0 : Math.max(0, attacker.might),
      doubleDice: critical,
    })
  }
  const damage = damageRoll?.total ?? 0
  const targetHpBefore =
    target.id === PLAYER_ID ? ctx.adv.player.stats.hp : (ctx.world.characters[target.id]?.stats.hp ?? 0)
  ctx.emit({
    type: 'attack',
    summary: `${nameOf(ctx, attacker.id)} attacks ${nameOf(ctx, target.id)} with ${weapon.name}: ${roll.dice[0]}${roll.modifier >= 0 ? '+' : ''}${roll.modifier} = ${roll.total} vs ${target.defense} — ${hit ? `${critical ? 'critical ' : ''}hit for ${damage}` : 'miss'}.`,
    attackerId: attacker.id,
    targetId: target.id,
    weapon: weapon.name,
    itemId: weapon.itemId,
    roll,
    modifiers,
    defense: target.defense,
    hit,
    critical,
    damage,
    damageRoll,
    targetHpAfter: Math.max(0, targetHpBefore - damage),
  })
  if (weapon.spendSlot !== null) spendUse(ctx, weapon.spendSlot)
  if (hit) {
    if (target.id === PLAYER_ID) damagePlayer(ctx, damage, `${nameOf(ctx, attacker.id)}'s ${weapon.name}`, attacker.id)
    else {
      const c = ctx.world.characters[target.id]
      if (c) damageCharacter(ctx, c, damage, `${nameOf(ctx, attacker.id)}'s ${weapon.name}`, attacker.id)
    }
  }
  return { hit, damage }
}

export function playerWeapon(ctx: Ctx, itemId: string | null): Weapon {
  if (!itemId) return unarmed(ctx.adv.player.stats.damage)
  const { item, slot } = requireHotbarItem(ctx, itemId)
  return weaponFromItem(item, ctx.adv.player.stats.damage, slot)
}

export function playerAttacks(ctx: Ctx, target: Character, weapon: Weapon): void {
  // M22: might and agility with what the player wears.
  const s = effectiveStats(ctx.adv.player)
  resolveAttack(ctx, { id: PLAYER_ID, might: s.might, agility: s.agility }, { id: target.id, defense: characterDefense(target) }, weapon)
}

function characterAttacksPlayer(ctx: Ctx, c: Character): void {
  resolveAttack(ctx, { id: c.id, might: c.stats.might, agility: c.stats.agility }, { id: PLAYER_ID, defense: playerDefense(ctx.world) }, characterWeapon(c))
}

/** Turn someone hostile (attacked or attacking) and sink their trust. */
export function makeHostile(ctx: Ctx, c: Character, reason: string): void {
  c.hostile = true
  if (c.trust > TRUST.attackedTrustMax) {
    const before = c.trust
    c.trust = TRUST.attackedTrustMax
    ctx.emit({
      type: 'trust_changed',
      summary: trustChangeSummary(c.name, before, c.trust, reason, 'hostile'),
      characterId: c.id,
      before,
      after: c.trust,
      requested: c.trust - before,
      tierBefore: trustTier(before),
      tierAfter: 'hostile',
      reason,
    })
  }
}

function rollInitiative(ctx: Ctx, id: string, agility: number): DiceRoll {
  return rollD20(ctx.rng, { purpose: 'initiative', actorId: id, label: `${nameOf(ctx, id)} initiative`, modifier: agility })
}

/**
 * Start a fight in the current room. `focusIds` join first; other hostile characters present
 * join up to MAX_ENEMIES_IN_COMBAT. Runs enemy turns that come before the player's. Every fight
 * that starts is recorded as an encounter (M13: the act's fights owed); `by` 'engine' marks an
 * ambush the engine staged because the storyteller was late.
 */
/**
 * Log a fight for the act's encounter budget (M13). Called when combat starts, and by attack when
 * the player's first blow ends it before it could (the danger was still met).
 */
export function recordEncounter(ctx: Ctx, by: 'story' | 'engine'): void {
  ctx.adv.encounters ??= []
  ctx.adv.encounters.push({ turn: ctx.adv.turn, act: ctx.adv.act, by })
  // Only the current act's fights are ever counted: the oldest can go (the schema caps the list).
  if (ctx.adv.encounters.length > MAX_ENCOUNTER_LOG) ctx.adv.encounters.splice(0, ctx.adv.encounters.length - MAX_ENCOUNTER_LOG)
}

export interface StartCombatOptions {
  /**
   * M20: the player has just woken (a death or a lost quest) in a room with a hostile still standing:
   * the fight is on at once, but the player moves first this round (enemies ahead of them in the
   * initiative order wait until the next round), so nobody is struck down again before they can act.
   */
  playerFirst?: boolean
  /** Log the fight for the act's encounter budget (M13). Off when the same fight resumes after a death. */
  record?: boolean
}

export function startCombat(ctx: Ctx, initiatorId: string, focusIds: string[], by: 'story' | 'engine' = 'story', opts: StartCombatOptions = {}): void {
  if (ctx.adv.combat) return
  const present = charactersInRoom(ctx.world)
  const ids: string[] = []
  for (const id of [...focusIds, ...present.filter((c) => c.hostile).map((c) => c.id)]) {
    const c = ctx.world.characters[id]
    if (!c || c.status !== 'active' || ids.includes(id) || ids.length >= MAX_ENEMIES_IN_COMBAT) continue
    c.hostile = true
    ids.push(id)
  }
  if (!ids.length) return
  const playerAgility = effectiveStats(ctx.adv.player).agility
  const rolls = [rollInitiative(ctx, PLAYER_ID, playerAgility), ...ids.map((id) => rollInitiative(ctx, id, ctx.world.characters[id]!.stats.agility))]
  const agilityOf = (id: string) => (id === PLAYER_ID ? playerAgility : (ctx.world.characters[id]?.stats.agility ?? 0))
  const order = rolls
    .map((r) => ({ id: r.actorId, initiative: r.total }))
    .sort((a, b) => b.initiative - a.initiative || agilityOf(b.id) - agilityOf(a.id) || (a.id === PLAYER_ID ? -1 : b.id === PLAYER_ID ? 1 : a.id.localeCompare(b.id)))
  const combat = {
    roomId: ctx.adv.currentRoomId,
    round: 1,
    order,
    turnIndex: 0,
    enemyIds: ids,
    playerDefending: false,
    startedTurn: ctx.adv.turn,
  }
  ctx.adv.combat = combat
  ctx.emit({
    type: 'combat_started',
    summary: `Combat! ${ids.map((id) => nameOf(ctx, id)).join(', ')} vs ${ctx.adv.player.name}. Order: ${order.map((o) => `${nameOf(ctx, o.id)} (${o.initiative})`).join(', ')}.`,
    roomId: ctx.adv.currentRoomId,
    enemyIds: ids,
    initiative: rolls,
    order: order.map((o) => o.id),
    initiatorId,
  })
  if (opts.record !== false) recordEncounter(ctx, by)
  ctx.addTension(rulesFor(ctx.adv).pacing.deltas.combatStarted, 'combat started')
  if (opts.playerFirst) {
    combat.turnIndex = order.findIndex((o) => o.id === PLAYER_ID)
    return
  }
  runEnemyTurns(ctx, 0)
}

/**
 * M20: hostile characters never stand idle in the player's room. Whenever the player walks into a
 * room (or wakes in one after a death or a lost quest) where an active hostile character stands, the
 * fight begins at once: walking back to an enemy restarts the fight, and waking beside one does too.
 * `how` 'wake' resumes the fight the player lost (not a new encounter; the player moves first).
 */
export function confrontHostiles(ctx: Ctx, how: 'enter' | 'wake'): void {
  if (ctx.adv.combat || ctx.adv.status !== 'active') return
  const hostile = charactersInRoom(ctx.world).filter((c) => c.hostile)
  if (!hostile.length) return
  const ids = hostile.map((c) => c.id)
  startCombat(ctx, ids[0]!, ids, 'story', how === 'wake' ? { playerFirst: true, record: false } : {})
}

/** Add a newly hostile character to a running fight (capacity permitting). */
export function joinCombat(ctx: Ctx, c: Character): boolean {
  const combat = ctx.adv.combat
  if (!combat || combat.enemyIds.includes(c.id)) return !!combat
  if (activeEnemyIds(ctx).length >= MAX_ENEMIES_IN_COMBAT) return false
  c.hostile = true
  const roll = rollInitiative(ctx, c.id, c.stats.agility)
  combat.enemyIds.push(c.id)
  let at = combat.order.findIndex((o) => o.initiative < roll.total)
  if (at < 0) at = combat.order.length
  combat.order.splice(at, 0, { id: c.id, initiative: roll.total })
  if (at <= combat.turnIndex) combat.turnIndex += 1
  ctx.emit({ type: 'combatant_joined', summary: `${c.name} joins the fight (initiative ${roll.total}).`, characterId: c.id, initiative: roll })
  return true
}

/**
 * Process turns from `startIndex` until it is the player's turn again, combat ends or the
 * player dies.
 */
export function runEnemyTurns(ctx: Ctx, startIndex: number): void {
  let index = startIndex
  for (let steps = 0; steps < COMBAT.maxEnemyTurnsPerCall; steps++) {
    const combat = ctx.adv.combat
    if (!combat || ctx.halted) return
    if (index >= combat.order.length) {
      index = 0
      combat.round += 1
      ctx.emit({ type: 'round_started', summary: `Round ${combat.round}.`, round: combat.round })
    }
    const actor = combat.order[index]!
    combat.turnIndex = index
    if (actor.id === PLAYER_ID) {
      combat.playerDefending = false
      return
    }
    const c = ctx.world.characters[actor.id]
    if (c && c.status === 'active' && c.hostile && c.roomId === combat.roomId) characterAttacksPlayer(ctx, c)
    index += 1
  }
}

function requirePlayerTurn(ctx: Ctx): void {
  const combat = ctx.adv.combat
  if (!combat) reject('not_in_combat', 'there is no fight going on')
  if (ctx.combatActionTaken) reject('not_allowed', 'the player already acted in combat this turn')
  if (combat.order[combat.turnIndex]?.id !== PLAYER_ID) reject('not_allowed', "it is not the player's turn")
}

/** Wrap one player combat action: check it is their turn, act, then let enemies respond. */
export function playerCombatTurn(ctx: Ctx, act: () => void): void {
  requirePlayerTurn(ctx)
  ctx.combatActionTaken = true
  const fight = ctx.adv.combat
  act()
  checkCombatOver(ctx)
  const combat = ctx.adv.combat
  // M20: a successful flight can walk straight into another fight (confrontHostiles), which has
  // already run its own opening turns: only the fight the player acted in carries on here.
  if (combat && combat === fight && !ctx.halted) runEnemyTurns(ctx, combat.turnIndex + 1)
}

export function applyCombatAction(ctx: Ctx, action: CombatAction): void {
  switch (action.kind) {
    case 'attack': {
      const target = requirePresent(ctx, action.targetId)
      const combat = ctx.adv.combat
      if (!combat) reject('not_in_combat', 'there is no fight going on')
      if (!combat.enemyIds.includes(target.id) && !joinCombat(ctx, target)) {
        reject('capacity', `at most ${MAX_ENEMIES_IN_COMBAT} enemies can fight at once`)
      }
      const weapon = playerWeapon(ctx, action.itemId)
      playerCombatTurn(ctx, () => {
        makeHostile(ctx, target, 'attacked by the player')
        playerAttacks(ctx, target, weapon)
      })
      return
    }
    case 'defend':
      playerCombatTurn(ctx, () => {
        ctx.adv.combat!.playerDefending = true
        ctx.emit({ type: 'defended', summary: `${ctx.adv.player.name} takes a defensive stance (+${COMBAT.defendBonus} defence).`, bonus: COMBAT.defendBonus })
      })
      return
    case 'flee':
      playerCombatTurn(ctx, () => flee(ctx))
      return
    case 'use_item': {
      const { item, slot } = requireHotbarItem(ctx, action.itemId)
      if (item.attributes.heal <= 0) reject('not_allowed', `${item.name} cannot be used in a fight; attack with it or use it creatively`)
      playerCombatTurn(ctx, () => applyHealingItem(ctx, item, slot))
      return
    }
  }
}

/**
 * A story turn during combat that used no combat action (talk, a narrative heal, nothing): the
 * player's turn passes and the enemies act, so typing cannot stall a fight (M6).
 */
export function passCombatTurn(ctx: Ctx): void {
  playerCombatTurn(ctx, () => {
    ctx.emit({ type: 'combat_passed', summary: `${ctx.adv.player.name} hesitates, and the enemies press on.` })
  })
}

/**
 * A hostile character stands down (M6 make_peace). Needs a successful skill check this story
 * turn (persuade, intimidate, bribe…: the dice decide, not the storyteller); bosses never yield.
 * They leave the fight (which ends in a truce if nobody is left) and their trust rises to wary.
 */
export function makePeace(ctx: Ctx, c: Character, reason: string): void {
  if (!c.hostile) reject('not_allowed', `${c.name} is not hostile`)
  if (c.role === 'boss') reject('not_allowed', `${c.name} will not stand down; this fight must be won`)
  if (ctx.adv.checkSucceededTurn !== ctx.adv.turn) {
    reject('not_allowed', 'standing down needs a successful skill_check or use_item this turn first (persuade, intimidate, bribe…)')
  }
  c.hostile = false
  if (c.trust < TRUST.peaceTrustMin) {
    const before = c.trust
    c.trust = TRUST.peaceTrustMin
    ctx.emit({
      type: 'trust_changed',
      summary: trustChangeSummary(c.name, before, c.trust, reason, trustTier(c.trust)),
      characterId: c.id,
      before,
      after: c.trust,
      requested: c.trust - before,
      tierBefore: trustTier(before),
      tierAfter: trustTier(c.trust),
      reason,
    })
  }
  ctx.emit({ type: 'peace_made', summary: `${c.name} stands down: ${reason}.`, characterId: c.id, name: c.name, reason })
  const combat = ctx.adv.combat
  if (!combat) return
  combat.enemyIds = combat.enemyIds.filter((id) => id !== c.id)
  const at = combat.order.findIndex((o) => o.id === c.id)
  if (at >= 0) {
    combat.order.splice(at, 1)
    if (at < combat.turnIndex) combat.turnIndex -= 1
  }
  if (activeEnemyIds(ctx).length === 0) {
    ctx.adv.combat = null
    ctx.emit({ type: 'combat_ended', summary: 'The fight ends in a truce.', outcome: 'truce', enemyIds: [...combat.enemyIds, c.id] })
  }
}

export function applyHealingItem(ctx: Ctx, item: Item, slot: number): void {
  // An item an open quest step needs is not drunk or eaten (M11; spendUse would keep it forever).
  guardItemRemoval(ctx, item, null)
  healPlayer(ctx, item.attributes.heal, item.name, 'item')
  const usesLeft = item.attributes.uses === null ? null : item.attributes.uses - 1
  ctx.emit({ type: 'item_used', summary: `${ctx.adv.player.name} uses ${item.name}.`, itemId: item.id, itemName: item.name, effect: 'heal', usesLeft })
  spendUse(ctx, slot)
}

function flee(ctx: Ctx): void {
  const combat = ctx.adv.combat!
  const enemies = activeEnemyIds(ctx).map((id) => ctx.world.characters[id]!)
  const dc = COMBAT.fleeBaseDc + Math.max(0, ...enemies.map((c) => c.stats.agility))
  const roll = rollD20(ctx.rng, {
    purpose: 'flee',
    actorId: PLAYER_ID,
    label: `${ctx.adv.player.name} tries to flee`,
    modifier: effectiveStats(ctx.adv.player).agility,
    target: dc,
  })
  const success = roll.success === true
  const back = ctx.adv.previousRoomId && ctx.world.rooms[ctx.adv.previousRoomId] ? ctx.adv.previousRoomId : null
  ctx.emit({
    type: 'flee_attempt',
    summary: `${ctx.adv.player.name} tries to flee: ${roll.total} vs ${dc} — ${success ? 'escapes' : 'fails'}.`,
    roll,
    success,
    toRoomId: success ? back : null,
  })
  if (!success) return
  ctx.adv.combat = null
  ctx.emit({ type: 'combat_ended', summary: `${ctx.adv.player.name} escapes the fight.`, outcome: 'fled', enemyIds: combat.enemyIds })
  ctx.addTension(rulesFor(ctx.adv).pacing.deltas.combatFled, 'fled a fight')
  if (back) {
    const room = ctx.world.rooms[ctx.adv.currentRoomId]
    const exit = room?.exits.find((e) => e.targetRoomId === back)
    enterRoom(ctx, back, exit?.id ?? 'back')
  }
}
