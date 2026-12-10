import {
  AUTO_WOUNDED_VARIANT,
  BASE_VARIANT_KEY,
  HOTBAR_SIZE,
  MAX_DEATHS,
  MAX_GROUND_ITEMS,
  MAX_VARIANTS_PER_CHARACTER,
  rulesFor,
} from './balance'
import { confrontHostiles } from './combat'
import { reject, type Ctx } from './context'
import type { CallOutcome, EventOf, PlayerStat } from './events'
import { guardItemRemoval, isItemProtected, onActAdvanced, onAdventureEnded } from './objectives'
import { checkAdvanceAct } from './pacing'
import { PLAYER_ID, type Act, type Character, type EndingOutcome, type Item } from './state'
import { carriedItems, effectiveStats } from './wear'
import { currentRoom, currentSpriteTarget, firstFreeSlot, hotbarIndexOf, itemIconRequest, variantEditsLeft } from './world'

/**
 * State transitions shared by tool handlers, combat and direct player actions. All take the
 * working Ctx and mutate it; they never throw except through `reject` for rule violations.
 */

// ---------------------------------------------------------------- lookups with rejection

export function requireCharacter(ctx: Ctx, id: string): Character {
  const c = findCharacter(ctx, id)
  if (!c) reject('not_found', `no character "${id}"`)
  return c
}

/**
 * The model sometimes passes a name where an id belongs, typically for a character it spawned
 * in the same round, whose id it has not seen yet (seen live with gemini-3.8-flash: spawn_character
 * "Finbar", then speak characterId "Finbar"). Accept an exact name (case and spacing ignored) when
 * it picks out one active character, preferring those in the current room.
 */
export function findCharacter(ctx: Ctx, idOrName: string): Character | undefined {
  return ctx.world.characters[idOrName] ?? characterByName(ctx, idOrName)
}

function characterByName(ctx: Ctx, name: string): Character | undefined {
  const key = name.trim().toLowerCase()
  if (!key) return undefined
  const named = Object.values(ctx.world.characters).filter((c) => c.status === 'active' && c.name.trim().toLowerCase() === key)
  const here = named.filter((c) => c.roomId === ctx.adv.currentRoomId)
  const pick = here.length > 0 ? here : named
  return pick.length === 1 ? pick[0] : undefined
}

export function requirePresent(ctx: Ctx, id: string): Character {
  const c = requireCharacter(ctx, id)
  if (c.status !== 'active' || c.roomId !== ctx.adv.currentRoomId) {
    reject('not_present', `${c.name} is not here`)
  }
  return c
}

export function requireHotbarItem(ctx: Ctx, itemId: string): { item: Item; slot: number } {
  const slot = hotbarIndexOf(ctx.world, itemId)
  const item = slot >= 0 ? ctx.adv.player.hotbar[slot] : null
  if (!item) {
    // M22: worn things are not in the hotbar; only the player takes them off (the You page).
    const worn = carriedItems(ctx.adv.player).find((it) => it.id === itemId)
    if (worn) reject('not_allowed', `${worn.name} is worn; only the player can take it off (and it must be taken off before it is used, given, sold or dropped)`)
    reject('not_found', `"${itemId}" is not in the player's hotbar`)
  }
  return { item, slot }
}

export function nameOf(ctx: Ctx, id: string): string {
  return id === PLAYER_ID ? ctx.adv.player.name : (ctx.world.characters[id]?.name ?? id)
}

// ---------------------------------------------------------------- items

/** Put an item in the first free hotbar slot; overflow lands on the current room's ground. */
export function giveToPlayer(
  ctx: Ctx,
  item: Item,
  from: 'new' | 'ground' | 'character',
  fromId: string | null,
  pricePaid: number,
): void {
  const slot = firstFreeSlot(ctx.world)
  const room = currentRoom(ctx.world)
  // M20: picking up, dropping, using and quest steps all find hotbar items by id: a second thing with
  // an id already carried gets a fresh one instead of shadowing the first.
  if (carriedItems(ctx.adv.player).some((it) => it.id === item.id)) item.id = ctx.nextId('item', item.name)
  if (slot < 0 && room.groundItems.length >= MAX_GROUND_ITEMS) {
    reject('capacity', `hotbar is full (${HOTBAR_SIZE}) and there is no room on the ground`)
  }
  if (slot >= 0) ctx.adv.player.hotbar[slot] = item
  else room.groundItems.push(item)
  const overflow = slot < 0
  ctx.emit({
    type: 'item_received',
    summary: overflow
      ? `${ctx.adv.player.name}'s hotbar is full; ${item.name} drops to the ground.`
      : `${ctx.adv.player.name} gets ${item.name}${pricePaid ? ` for ${pricePaid} gold` : ''}.`,
    item,
    from,
    fromId,
    slot: overflow ? null : slot,
    overflow,
    pricePaid,
  })
  // Any item without an icon yet gets one (new items, a character's goods, old loot). The
  // asset hash depends only on the picture's description, so identical items share one image.
  if (item.sprite.assetId === null) {
    ctx.emit({ type: 'image_requested', summary: `Draw icon for ${item.name}.`, request: itemIconRequest(item, ctx.adv.artStyle) })
  }
}

export function removeFromHotbar(
  ctx: Ctx,
  slot: number,
  cause: 'taken' | 'dropped' | 'consumed' | 'broken' | 'crafted' | 'sold',
  toCharacterId: string | null = null,
  payment = 0,
): Item {
  const item = ctx.adv.player.hotbar[slot]
  if (!item) reject('not_found', `hotbar slot ${slot} is empty`)
  // M11: what an open quest step needs stays with the player (handing it to the right person is fine).
  guardItemRemoval(ctx, item, cause === 'taken' ? toCharacterId : null)
  ctx.adv.player.hotbar[slot] = null
  const verb = { taken: 'loses', dropped: 'drops', consumed: 'uses up', broken: 'breaks', crafted: 'combines', sold: 'sells' }[cause]
  ctx.emit({
    type: 'item_removed',
    summary: `${ctx.adv.player.name} ${verb} ${item.name}${toCharacterId ? ` to ${nameOf(ctx, toCharacterId)}` : ''}${payment ? ` for ${payment} gold` : ''}.`,
    itemId: item.id,
    itemName: item.name,
    cause,
    toCharacterId,
    payment,
  })
  return item
}

/**
 * Spend one use of a limited item (consumables, and since M12 any item made single-use); removes
 * it at zero ("is spent"). An item an open quest step needs (M11) is used without being spent.
 * Returns uses left (null = unlimited).
 */
export function spendUse(ctx: Ctx, slot: number): number | null {
  const item = ctx.adv.player.hotbar[slot]
  if (!item || item.attributes.uses === null) return null
  if (isItemProtected(ctx.adv, item.id)) return item.attributes.uses
  item.attributes.uses = Math.max(0, item.attributes.uses - 1)
  const left = item.attributes.uses
  if (left === 0) removeFromHotbar(ctx, slot, 'consumed')
  return left
}

// ---------------------------------------------------------------- the player's numbers (M12)

type PlayerChangeKind = EventOf<'player_changed'>['kind']

const STAT_WORDS: Record<PlayerStat, string> = { hp: 'health', maxHp: 'max health', gold: 'gold', might: 'might', agility: 'agility', wits: 'wits', armor: 'armour' }

/**
 * A player number as the player has it: gold, health, and (M22) max health and stats with what they
 * wear (wear.ts effectiveStats). Every notice and the M12 audit work on these numbers.
 */
export function readPlayerStat(ctx: Ctx, stat: PlayerStat): number {
  const p = ctx.adv.player
  if (stat === 'gold') return p.gold
  if (stat === 'hp') return p.stats.hp
  return effectiveStats(p)[stat]
}

/**
 * The one way the engine changes the player's health, max health, gold or a stat (M12): sets the
 * value and emits `player_changed` with the cause the player reads in a notice. No event when
 * nothing changes. Returns the change applied. (The engine audits every call: engine.ts auditPlayer.)
 * M22: `after` is the number as the player has it (readPlayerStat, worn bonuses included); a stat or
 * max health moves the player's own number by the same amount.
 */
export function setPlayerStat(ctx: Ctx, stat: PlayerStat, after: number, cause: string, kind: PlayerChangeKind): number {
  const p = ctx.adv.player
  const before = readPlayerStat(ctx, stat)
  const value = Math.round(after)
  if (value === before) return 0
  if (stat === 'gold') p.gold = value
  else if (stat === 'hp') p.stats.hp = value
  else p.stats[stat] += value - before
  const delta = value - before
  const why = cause.trim() || 'the story'
  ctx.emit({
    type: 'player_changed',
    summary: `${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${STAT_WORDS[stat]}: ${why}.`,
    stat,
    before,
    after: value,
    delta,
    cause: why,
    kind,
  })
  return delta
}

/** Gold in or out (trades, rewards); never below zero. */
export function changeGold(ctx: Ctx, delta: number, cause: string, kind: PlayerChangeKind): number {
  return setPlayerStat(ctx, 'gold', Math.max(0, ctx.adv.player.gold + delta), cause, kind)
}

// ---------------------------------------------------------------- hp

export function healPlayer(ctx: Ctx, amount: number, source: string, kind: PlayerChangeKind = 'healing'): number {
  const s = ctx.adv.player.stats
  const maxHp = effectiveStats(ctx.adv.player).maxHp
  const applied = Math.max(0, Math.min(amount, maxHp - s.hp))
  setPlayerStat(ctx, 'hp', s.hp + applied, source, kind)
  ctx.emit({
    type: 'healed',
    summary: `${ctx.adv.player.name} recovers ${applied} HP from ${source} (${s.hp}/${maxHp}).`,
    targetId: PLAYER_ID,
    amount: applied,
    hpAfter: s.hp,
    source,
  })
  return applied
}

export function healCharacter(ctx: Ctx, c: Character, amount: number, source: string): number {
  const applied = Math.max(0, Math.min(amount, c.stats.maxHp - c.stats.hp))
  c.stats.hp += applied
  ctx.emit({
    type: 'healed',
    summary: `${c.name} recovers ${applied} HP from ${source} (${c.stats.hp}/${c.stats.maxHp}).`,
    targetId: c.id,
    amount: applied,
    hpAfter: c.stats.hp,
    source,
  })
  return applied
}

export function damagePlayer(ctx: Ctx, amount: number, cause: string, sourceId: string | null): void {
  const s = ctx.adv.player.stats
  const before = s.hp
  setPlayerStat(ctx, 'hp', Math.max(0, before - Math.max(0, amount)), cause, 'harm')
  ctx.emit({
    type: 'damaged',
    summary: `${ctx.adv.player.name} takes ${before - s.hp} damage from ${cause} (${s.hp}/${effectiveStats(ctx.adv.player).maxHp}).`,
    targetId: PLAYER_ID,
    sourceId,
    amount: before - s.hp,
    hpBefore: before,
    hpAfter: s.hp,
    cause,
  })
  ctx.addTension((before - s.hp) * rulesFor(ctx.adv).pacing.deltas.playerHurtPerHp, 'player hurt')
  if (s.hp <= 0) playerDies(ctx, cause)
}

export function damageCharacter(ctx: Ctx, c: Character, amount: number, cause: string, sourceId: string | null): void {
  const before = c.stats.hp
  c.stats.hp = Math.max(0, before - Math.max(0, amount))
  ctx.emit({
    type: 'damaged',
    summary: `${c.name} takes ${before - c.stats.hp} damage from ${cause} (${c.stats.hp}/${c.stats.maxHp}).`,
    targetId: c.id,
    sourceId,
    amount: before - c.stats.hp,
    hpBefore: before,
    hpAfter: c.stats.hp,
    cause,
  })
  if (c.stats.hp <= 0) {
    defeatCharacter(ctx, c)
    return
  }
  const half = c.stats.maxHp / 2
  if (AUTO_WOUNDED_VARIANT && ctx.draw.wounded && before > half && c.stats.hp <= half) {
    addVariant(ctx, c, 'wounded', `${c.name} is visibly wounded`, 'add visible wounds, torn clothing and exhaustion; keep identity, pose and framing identical', true)
  }
}

/**
 * Add an appearance change for a character (M6 rules):
 *  - A drawn change is a sprite edit **stacked on the current sprite** (base or active variant),
 *    so earlier changes stay visible (wounds under new armour). The request's parent is that
 *    sprite, so every variant chains back to the base asset and identical edits of the same
 *    picture share one cached image. Trade-off: each edit can drift a little from the original
 *    look; MAX_DRAWN_VARIANTS_PER_CHARACTER (3) bounds both cost and drift.
 *  - Past the paid caps (per character and per adventure) the change is recorded text-only
 *    (`drawn: false`): the story context still lists it, the picture stays as it is.
 *  - `auto` (the engine's wounded variant) never rejects: duplicates or a full cap are skipped.
 * Returns the variant key, or null if skipped.
 */
export function addVariant(ctx: Ctx, c: Character, key: string, description: string, editPrompt: string, auto = false): string | null {
  let finalKey = key
  if (c.sprite.variants.some((v) => v.key === key)) {
    if (auto) return null
    let n = 2
    while (c.sprite.variants.some((v) => v.key === `${key}-${n}`)) n++
    finalKey = `${key}-${n}`
  }
  if (c.sprite.variants.length >= MAX_VARIANTS_PER_CHARACTER) {
    if (auto) return null
    reject('capacity', `${c.name} already has ${MAX_VARIANTS_PER_CHARACTER} appearance changes`)
  }
  const allowed = auto ? ctx.draw.wounded : ctx.draw.appearance
  const drawn = allowed && variantEditsLeft(ctx.world, c.id) > 0
  if (!drawn) {
    if (auto) return null
    ctx.clamp('drawn', true, false, allowed ? 'picture edit limit reached: the change is kept in the story but not drawn' : 'the player switched character picture edits off: the change is kept in the story but not drawn')
  }
  const parent = currentSpriteTarget(c)
  c.sprite.variants.push({
    key: finalKey,
    description,
    editPrompt,
    parentKey: drawn ? c.sprite.activeVariant : null,
    assetId: null,
    createdTurn: ctx.adv.turn,
    drawn,
  })
  if (drawn) c.sprite.activeVariant = finalKey
  ctx.emit({ type: 'appearance_altered', summary: `${c.name}: ${description}.`, characterId: c.id, variantKey: finalKey, description, drawn })
  if (!drawn) return finalKey
  ctx.emit({
    type: 'image_requested',
    summary: `Edit sprite of ${c.name} (${finalKey}).`,
    request: {
      kind: 'sprite_variant',
      target: { owner: 'character', ownerId: c.id, slot: 'variant', key: finalKey, orientation: null },
      prompt: editPrompt,
      artStyle: ctx.adv.artStyle,
      parent,
      transparent: true,
      aspectRatio: '3:4',
    },
  })
  return finalKey
}

/** Switch a character back to their original sprite (free: the base image already exists). */
export function restoreBaseSprite(ctx: Ctx, c: Character, description: string): void {
  if (c.sprite.activeVariant === null) reject('not_allowed', `${c.name} already looks like their original self`)
  c.sprite.activeVariant = null
  const text = description || 'looks like their old self again'
  ctx.emit({ type: 'appearance_altered', summary: `${c.name}: ${text}.`, characterId: c.id, variantKey: BASE_VARIANT_KEY, description: text, drawn: false })
}

/**
 * Free the room slot a character occupied. `keepPlace` (defeat) leaves `c.slotId` pointing at
 * where they fell, so the client can draw the fallen body there until someone else takes the
 * slot (M6: a CSS treatment, no extra image).
 */
function freeSlot(ctx: Ctx, c: Character, keepPlace = false): void {
  if (!c.roomId) return
  const room = ctx.world.rooms[c.roomId]
  for (const s of room?.slots ?? []) if (s.characterId === c.id) s.characterId = null
  if (!keepPlace) c.slotId = null
}

export function defeatCharacter(ctx: Ctx, c: Character): void {
  c.stats.hp = 0
  c.status = 'defeated'
  const room = c.roomId ? ctx.world.rooms[c.roomId] : undefined
  const dropped: string[] = []
  if (room) {
    while (c.inventory.length && room.groundItems.length < MAX_GROUND_ITEMS) {
      const it = c.inventory.shift()!
      it.origin = 'loot'
      room.groundItems.push(it)
      dropped.push(it.id)
    }
  }
  const lootWithoutIcon = room ? room.groundItems.filter((it) => dropped.includes(it.id) && it.sprite.assetId === null) : []
  freeSlot(ctx, c, true)
  ctx.emit({
    type: 'character_defeated',
    summary: `${c.name} is defeated${dropped.length ? ` and drops ${dropped.length} item(s)` : ''}.`,
    characterId: c.id,
    name: c.name,
    droppedItemIds: dropped,
  })
  for (const it of lootWithoutIcon) {
    ctx.emit({ type: 'image_requested', summary: `Draw icon for ${it.name}.`, request: itemIconRequest(it, ctx.adv.artStyle) })
  }
  if (c.hostile) ctx.addTension(rulesFor(ctx.adv).pacing.deltas.enemyDefeated, 'enemy defeated')
  checkCombatOver(ctx)
}

export function departCharacter(ctx: Ctx, c: Character, reason: string): void {
  freeSlot(ctx, c)
  c.status = 'departed'
  c.roomId = null
  ctx.emit({ type: 'character_departed', summary: `${c.name} leaves: ${reason}.`, characterId: c.id, name: c.name, reason })
  checkCombatOver(ctx)
}

// ---------------------------------------------------------------- combat end

export function activeEnemyIds(ctx: Ctx): string[] {
  const combat = ctx.adv.combat
  if (!combat) return []
  return combat.enemyIds.filter((id) => {
    const c = ctx.world.characters[id]
    return !!c && c.status === 'active' && c.roomId === combat.roomId && c.hostile
  })
}

/** Ends combat with victory once no enemy is left standing. */
export function checkCombatOver(ctx: Ctx): void {
  const combat = ctx.adv.combat
  if (!combat || activeEnemyIds(ctx).length > 0) return
  ctx.adv.combat = null
  ctx.emit({ type: 'combat_ended', summary: 'The fight is won.', outcome: 'victory', enemyIds: combat.enemyIds })
}

// ---------------------------------------------------------------- death

/**
 * The player is down: a life is spent, the checkpoint restored, or on the last life the story
 * ends in defeat. `kind` 'objective_lost' (M11) is the primary objective's fail condition: the
 * same flow, only the words differ.
 */
export function playerDies(ctx: Ctx, cause: string, kind: 'died' | 'objective_lost' = 'died'): void {
  const p = ctx.adv.player
  p.deaths += 1
  const livesLeft = Math.max(0, MAX_DEATHS - p.deaths)
  const lives = livesLeft ? ` ${livesLeft} ${livesLeft === 1 ? 'life' : 'lives'} left.` : ''
  ctx.emit({
    type: 'player_died',
    summary: kind === 'objective_lost' ? `The quest is lost (${cause}).${lives}` : `${p.name} falls (${cause}).${lives}`,
    deaths: p.deaths,
    livesLeft,
    cause,
    kind,
  })
  const combat = ctx.adv.combat
  if (combat) {
    // Surviving enemies recover: the fight can be retried from the checkpoint.
    for (const id of combat.enemyIds) {
      const c = ctx.world.characters[id]
      if (c && c.status === 'active') c.stats.hp = c.stats.maxHp
    }
    ctx.adv.combat = null
    ctx.emit({ type: 'combat_ended', summary: 'The fight is lost.', outcome: 'player_defeated', enemyIds: combat.enemyIds })
  }
  if (livesLeft === 0) {
    endAdventure(ctx, 'defeat', kind === 'objective_lost' ? `The quest was lost for good: ${cause}.` : `${p.name} has fallen for the last time.`)
    return
  }
  const maxHp = effectiveStats(p).maxHp
  const cp = ctx.adv.checkpoint ?? { roomId: ctx.adv.currentRoomId, previousRoomId: ctx.adv.previousRoomId, turn: ctx.adv.turn, playerHp: maxHp }
  // M20: the player wakes in the room they came from (away from what felled them); in the first
  // room, with nowhere they came from, they wake where they are.
  const wakeRoomId = wakeRoomOf(ctx, cp.previousRoomId)
  const place = ctx.world.rooms[wakeRoomId]?.name ?? 'the last safe place'
  // Health as it was on entering the checkpoint room, and at least half (M12: announced; after a
  // lost quest the player was not down, so this may also lower it).
  setPlayerStat(
    ctx,
    'hp',
    Math.min(maxHp, Math.max(cp.playerHp, Math.ceil(maxHp / 2))),
    kind === 'objective_lost' ? `time turns back to ${place}` : `you wake in ${place}`,
    'restore',
  )
  ctx.adv.currentRoomId = wakeRoomId
  // Nowhere to flee back to from here: the way they came is where they fell.
  ctx.adv.previousRoomId = null
  // The next fall in this room wakes them here again (until they move on).
  ctx.adv.checkpoint = { roomId: wakeRoomId, previousRoomId: null, turn: ctx.adv.turn, playerHp: Math.max(1, p.stats.hp) }
  ctx.emit({
    type: 'checkpoint_restored',
    summary: `${p.name} wakes in ${place} with ${p.stats.hp} HP.`,
    roomId: wakeRoomId,
    hp: p.stats.hp,
  })
  ctx.addTension(rulesFor(ctx.adv).pacing.deltas.playerDied, 'player died')
  // A hostile still standing here (the first room, or one waiting where they came from) does not
  // stand idle: the fight is on at once, with the player to move first.
  confrontHostiles(ctx, 'wake')
  ctx.halt('superseded', 'the player died and was returned to the checkpoint')
}

/** Where a fallen player wakes (M20): the room they came from if it still exists, else where they are. */
function wakeRoomOf(ctx: Ctx, cameFrom: string | null): string {
  const back = cameFrom ?? ctx.adv.previousRoomId
  return back && back !== ctx.adv.currentRoomId && ctx.world.rooms[back] ? back : ctx.adv.currentRoomId
}

// ---------------------------------------------------------------- movement

export function enterRoom(ctx: Ctx, toRoomId: string, exitId: string): void {
  const from = ctx.adv.currentRoomId
  const room = ctx.world.rooms[toRoomId]
  if (!room) reject('not_found', `room "${toRoomId}" is not loaded`)
  const firstVisit = room.visits === 0
  room.visits += 1
  // M13: places per act count first visits.
  if (firstVisit) recordFirstVisit(ctx, toRoomId)
  ctx.adv.previousRoomId = from
  ctx.adv.currentRoomId = toRoomId
  ctx.emit({ type: 'moved', summary: `${ctx.adv.player.name} goes ${exitId} to ${room.name}.`, fromRoomId: from, toRoomId, exitId, firstVisit })
  ctx.adv.checkpoint = { roomId: toRoomId, previousRoomId: from, turn: ctx.adv.turn, playerHp: Math.max(1, ctx.adv.player.stats.hp) }
  ctx.emit({ type: 'checkpoint_taken', summary: `Checkpoint: ${room.name}.`, roomId: toRoomId, hp: ctx.adv.checkpoint.playerHp })
  // M20: walking in on a hostile character (back to a fight that was lost or fled, or one who only
  // threatened) starts the fight at once.
  confrontHostiles(ctx, 'enter')
}

/** Note the first time the player stands in a room (M13 places per act; once per room). */
export function recordFirstVisit(ctx: Ctx, roomId: string): void {
  const adv = ctx.adv
  adv.firstVisits ??= []
  if (adv.firstVisits.some((v) => v.roomId === roomId)) return
  adv.firstVisits.push({ roomId, turn: adv.turn, act: adv.act })
}

// ---------------------------------------------------------------- story

export function advanceAct(ctx: Ctx, reason: string, forced: boolean): void {
  if (!forced) {
    const check = checkAdvanceAct(ctx.adv, ctx.world)
    if (!check.ok) reject(ctx.adv.act === 3 ? 'not_allowed' : 'too_early', check.reason)
  }
  if (ctx.adv.act === 3) return
  const from = ctx.adv.act
  const to = (from + 1) as Act
  ctx.adv.act = to
  ctx.adv.actStartedTurn = ctx.adv.turn
  // M12: an act change no longer raises max health or heals (that was the unexplained jump the
  // owner saw); growth is earned in the story (improve_player).
  ctx.emit({
    type: 'act_advanced',
    summary: `Act ${to} begins${forced ? ' (the story moves on)' : ''}: ${ctx.adv.outline.acts[to - 1]?.title ?? ''}.`,
    from,
    to,
    forced,
    reason,
    maxHpGain: 0,
  })
  onActAdvanced(ctx, from, forced)
  const before = ctx.adv.tension
  ctx.adv.tension = rulesFor(ctx.adv).pacing.acts[to].startTension
  if (before !== ctx.adv.tension) {
    ctx.emit({ type: 'tension_changed', summary: `Tension reset to ${ctx.adv.tension} for act ${to}.`, before, after: ctx.adv.tension, reason: `act ${to} begins` })
  }
}

export function endAdventure(ctx: Ctx, outcome: EndingOutcome, summary: string): void {
  ctx.adv.status = 'ended'
  ctx.adv.combat = null
  ctx.adv.ending = { outcome, summary, turn: ctx.adv.turn }
  onAdventureEnded(ctx)
  ctx.emit({ type: 'adventure_ended', summary: `The adventure ends (${outcome}): ${summary}`, outcome, epilogue: summary, turn: ctx.adv.turn })
  ctx.halt('adventure_over', 'the adventure has ended')
}

export type { CallOutcome }
