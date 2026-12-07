import {
  MAX_DRAWN_VARIANTS_PER_CHARACTER,
  PLAYER_ID,
  averageDamage,
  diceNotation,
  type Character,
  type CombatState,
  type EventOf,
  type Item,
  type TurnRecord,
} from '@adventure/shared'
import type { HotbarSelection } from './hotbarSelection'

/**
 * Pure combat helpers for the client (M6): which enemy is targeted, which weapon an Attack
 * uses, the turn order to show, what the newest log entry did to whom (hit feedback), and the
 * death / checkpoint notice. All derived from Firestore state; nothing here rolls dice.
 */

/** Enemies still fighting, in the fight's own order. */
export function activeEnemies(combat: CombatState | null, characters: readonly Character[]): Character[] {
  if (!combat) return []
  const byId = new Map(characters.map((c) => [c.id, c]))
  return combat.enemyIds.map((id) => byId.get(id)).filter((c): c is Character => !!c && c.status === 'active' && c.hostile)
}

/** The chosen target while it is still fighting, else the first enemy. */
export function pickTarget(enemies: readonly Character[], chosenId: string | null): Character | null {
  return enemies.find((e) => e.id === chosenId) ?? enemies[0] ?? null
}

const score = (it: Item) => (it.attributes.damage ? averageDamage(it.attributes.damage) + it.attributes.attackBonus : -1)

/** Strongest weapon in the hotbar (average damage + attack bonus), or null (bare hands). */
export function bestWeapon(hotbar: readonly (Item | null)[]): Item | null {
  let best: Item | null = null
  for (const it of hotbar) if (it?.attributes.damage && (!best || score(it) > score(best))) best = it
  return best
}

export interface AttackWeapon {
  /** Hotbar item to attack with; null = bare hands. */
  item: Item | null
  /** Button / log label: "Short Sword", "Torch (improvised)", "bare hands". */
  label: string
  /** Short numbers line, e.g. "1d6+1, +1 to hit". */
  detail: string
  /** True when it is the selected hotbar item rather than the automatic best one. */
  chosen: boolean
}

/**
 * What Attack swings: the selected hotbar item (any item can be swung; one without damage dice
 * is improvised) unless it is a healing consumable, else the best weapon, else bare hands.
 */
export function attackWeapon(hotbar: readonly (Item | null)[], selection: HotbarSelection, unarmed: { count: number; sides: number; bonus: number }): AttackWeapon {
  const selected = selection.mode === 'use' ? (hotbar.find((it) => it?.id === selection.itemId) ?? null) : null
  const pick = selected && selected.attributes.heal <= 0 ? selected : bestWeapon(hotbar)
  if (!pick) return { item: null, label: 'bare hands', detail: diceNotation(unarmed), chosen: false }
  const a = pick.attributes
  if (!a.damage) return { item: pick, label: `${pick.name} (improvised)`, detail: diceNotation(unarmed), chosen: pick === selected }
  return { item: pick, label: pick.name, detail: `${diceNotation(a.damage)}${a.attackBonus ? `, ${a.attackBonus > 0 ? '+' : ''}${a.attackBonus} to hit` : ''}`, chosen: pick === selected }
}

/** Items that heal (Use item in a fight only accepts these). */
export function healingItems(hotbar: readonly (Item | null)[]): Item[] {
  return hotbar.filter((it): it is Item => !!it && it.attributes.heal > 0)
}

export interface OrderEntry {
  id: string
  name: string
  /** Acts now (between server calls this is always the player). */
  current: boolean
  player: boolean
  /** Fell or left: shown struck through until the round is over. */
  out: boolean
}

export function turnOrder(combat: CombatState, characters: readonly Character[], playerName: string): OrderEntry[] {
  const byId = new Map(characters.map((c) => [c.id, c]))
  return combat.order.map((o, i) => {
    const c = byId.get(o.id)
    return {
      id: o.id,
      name: o.id === PLAYER_ID ? playerName : (c?.name ?? 'Someone'),
      current: i === combat.turnIndex,
      player: o.id === PLAYER_ID,
      out: o.id !== PLAYER_ID && (!c || c.status !== 'active' || !c.hostile),
    }
  })
}

export type HitKind = 'hit' | 'crit' | 'miss'

export interface HitFeedback {
  /** Character id or 'player'. */
  targetId: string
  kind: HitKind
  damage: number
}

/** Newest log entry (the one that just arrived). */
export function newestEntry(turns: readonly TurnRecord[]): TurnRecord | null {
  return turns.at(-1) ?? null
}

/**
 * One feedback mark per target hit or missed in a log entry: the biggest thing that happened
 * to them (a crit beats a hit beats a miss; damage adds up).
 */
export function hitFeedback(entry: TurnRecord | null): HitFeedback[] {
  if (!entry) return []
  const out = new Map<string, HitFeedback>()
  const rank: Record<HitKind, number> = { miss: 0, hit: 1, crit: 2 }
  for (const e of entry.events) {
    if (e.type !== 'attack') continue
    const kind: HitKind = !e.hit ? 'miss' : e.critical ? 'crit' : 'hit'
    const prev = out.get(e.targetId)
    out.set(e.targetId, {
      targetId: e.targetId,
      kind: prev && rank[prev.kind] > rank[kind] ? prev.kind : kind,
      damage: (prev?.damage ?? 0) + e.damage,
    })
  }
  return [...out.values()]
}

export interface DeathNotice {
  n: number
  livesLeft: number
  cause: string
  /** Room and HP the player woke with (null on the final death). */
  restored: { roomId: string; hp: number } | null
  /** M11: 'objective_lost' when the main quest's condition broke (same flow, other words). */
  kind: 'died' | 'objective_lost'
}

/** The player's death in the newest entry, if any (drives the "You fell" screen). */
export function deathNotice(entry: TurnRecord | null): DeathNotice | null {
  if (!entry) return null
  const died = entry.events.find((e): e is EventOf<'player_died'> => e.type === 'player_died')
  if (!died) return null
  const restored = entry.events.find((e): e is EventOf<'checkpoint_restored'> => e.type === 'checkpoint_restored')
  return { n: entry.n, livesLeft: died.livesLeft, cause: died.cause, restored: restored ? { roomId: restored.roomId, hp: restored.hp } : null, kind: died.kind }
}

/** How the newest fight ended, for the victory / loot card ("victory", "fled", "truce"). */
export function combatEnding(entry: TurnRecord | null): { outcome: EventOf<'combat_ended'>['outcome']; lootIds: string[] } | null {
  if (!entry) return null
  const ended = entry.events.find((e): e is EventOf<'combat_ended'> => e.type === 'combat_ended')
  if (!ended) return null
  const lootIds = entry.events.flatMap((e) => (e.type === 'character_defeated' ? e.droppedItemIds : []))
  return { outcome: ended.outcome, lootIds }
}

// ---------------------------------------------------------------- sprites

/** Longest sprite chain the scene follows: base + every drawn variant. */
export const MAX_SPRITE_CHAIN = MAX_DRAWN_VARIANTS_PER_CHARACTER + 1

/**
 * Asset ids to try for a character's sprite, best first: the active variant, then the variant
 * it was edited from, and so on down to the base sprite. While a new edit is drawn the scene
 * shows the first ready one, so the sprite never disappears. Always MAX_SPRITE_CHAIN long
 * (null-padded) so callers can index a flat list of views.
 */
export function spriteChain(c: Character): (string | null)[] {
  const out: (string | null)[] = []
  const byKey = new Map(c.sprite.variants.map((v) => [v.key, v]))
  const seen = new Set<string>()
  let key = c.sprite.activeVariant
  while (key && !seen.has(key) && out.length < MAX_SPRITE_CHAIN - 1) {
    seen.add(key)
    const v = byKey.get(key)
    if (!v) break
    out.push(v.assetId)
    key = v.parentKey
  }
  out.push(c.sprite.assetId)
  while (out.length < MAX_SPRITE_CHAIN) out.push(null)
  return out
}

/** First ready view in a chain (else the first one that exists at all, for its status). */
export function firstReady<T extends { status: string }>(views: readonly T[]): T {
  return views.find((v) => v.status === 'ready') ?? views.find((v) => v.status !== 'none') ?? views[0]!
}
