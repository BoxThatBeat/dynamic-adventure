import { DEFAULT_SLOTS } from './game/balance'
import type { ResolvedEvent } from './game/events'
import type { Adventure, Character, EndingOutcome, Orientation, Room, SlotPosition } from './game/state'
import type { TurnRecord } from './game/turn'

/**
 * Adventure recap (M7): the key scenes of a finished adventure and its stats, computed from the
 * turn log plus the final rooms and characters. Pure and deterministic, so the client can build
 * the end screen and postcards from data that is already stored (no model call, no new images).
 *
 * "What the scene looked like at the time" is reconstructed from the log: the drawn scars a room
 * had by then (the background chain link of that moment) and each character's active sprite
 * variant by then (appearance changes, including the automatic wounded one, are all events).
 * When the log is incomplete (entries missing from the start), the scene falls back to the
 * final state and is flagged `approximate`.
 */

/** Most scenes a recap keeps (postcard tiles). */
export const MAX_KEY_SCENES = 6
/** Most characters drawn in one scene (rooms have four slots). */
export const MAX_SCENE_CHARACTERS = 4

export type KeySceneKind = 'opening' | 'act' | 'boss' | 'victory' | 'peace' | 'death' | 'scar' | 'look' | 'craft' | 'meeting' | 'ending'

/**
 * Selection priority. The opening and the ending are always kept; the rest fill the remaining
 * places by priority (ties: earlier first). The weights are the design: big story beats first.
 */
export const KEY_SCENE_PRIORITY: Record<KeySceneKind, number> = {
  opening: 1000,
  ending: 1000,
  boss: 90,
  act: 80,
  peace: 70,
  victory: 60,
  death: 55,
  scar: 50,
  look: 35,
  craft: 30,
  meeting: 25,
}

/** Of one kind (other than opening/ending), at most this many scenes. */
const MAX_PER_KIND = 2

export interface SceneCharacter {
  id: string
  /** Slot the character stood in at the time (null: not known; the renderer picks a free one). */
  slotId: string | null
  /** Active sprite variant key at the time (null = the base sprite). */
  variant: string | null
  /** Drawn as fallen (defeated in this scene or before it). */
  fallen: boolean
}

export interface KeyScene {
  kind: KeySceneKind
  /** Log entry (`turns/{n}`) and the story turn after it. */
  n: number
  storyTurn: number
  /** Position of the deciding event inside the entry. */
  eventIndex: number
  /** Room the player was in at that moment (null if unknown). */
  roomId: string | null
  /** Drawn scar ids of that room by then, oldest first (picks the background chain link). */
  scarIds: string[]
  characters: SceneCharacter[]
  /** An item to show as a badge (crafted item), if any. */
  itemId: string | null
  /** Short caption (a few words), from event data: no model call. */
  caption: string
  /** Longer line (the ending's summary, a scar's description) or null. */
  detail: string | null
  /** Built from the final state instead of the state at the time (incomplete log). */
  approximate: boolean
}

export const OUTCOME_TITLES: Record<EndingOutcome, string> = {
  victory: 'Victory',
  bittersweet: 'A bittersweet end',
  tragedy: 'A tragic end',
  defeat: 'Defeated',
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

/** Log entries are complete when they run 0, 1, 2… without gaps. */
export function logIsComplete(turns: readonly Pick<TurnRecord, 'n'>[]): boolean {
  return turns.length > 0 && turns.every((t, i) => t.n === i)
}

interface Presence {
  roomId: string | null
  slotId: string | null
  status: 'active' | 'defeated' | 'departed'
  variant: string | null
  name: string
  role: string
}

interface Candidate extends Omit<KeyScene, 'approximate'> {
  score: number
}

/**
 * Walks the log once, tracking where the player is, who stands where (and how they look), and
 * which scars each room has, and turns notable events into candidate scenes.
 */
function candidates(adventure: Pick<Adventure, 'outline' | 'ending' | 'currentRoomId'>, turns: readonly TurnRecord[], rooms: Readonly<Record<string, Room>>): Candidate[] {
  const people = new Map<string, Presence>()
  const scars = new Map<string, string[]>()
  let room: string | null = null
  let fight: string[] = []
  const out: Candidate[] = []
  let meetings = 0

  const present = (roomId: string | null, extra: readonly string[] = [], fallenIds: readonly string[] = []): SceneCharacter[] => {
    const ids = [...extra]
    for (const [id, p] of people) if (p.roomId === roomId && p.status === 'active' && !ids.includes(id)) ids.push(id)
    for (const id of fallenIds) if (!ids.includes(id)) ids.push(id)
    return ids
      .filter((id) => people.has(id))
      .slice(0, MAX_SCENE_CHARACTERS)
      .map((id) => {
        const p = people.get(id)!
        return { id, slotId: p.slotId, variant: p.variant, fallen: p.status === 'defeated' }
      })
  }
  const nameOf = (id: string) => people.get(id)?.name ?? 'a foe'
  const push = (t: TurnRecord, i: number, kind: KeySceneKind, caption: string, extra: Partial<Candidate> = {}) => {
    out.push({
      kind,
      n: t.n,
      storyTurn: t.storyTurn,
      eventIndex: i,
      roomId: room,
      scarIds: room ? [...(scars.get(room) ?? [])] : [],
      characters: present(room),
      itemId: null,
      caption: clip(caption, 60),
      detail: null,
      score: KEY_SCENE_PRIORITY[kind],
      ...extra,
    })
  }

  for (const t of turns) {
    t.events.forEach((e: ResolvedEvent, i) => {
      switch (e.type) {
        case 'room_created':
          if (e.fromRoomId === null && room === null) {
            room = e.roomId
            push(t, i, 'opening', `Where it began: ${e.name}`)
          }
          break
        case 'moved':
          room = e.toRoomId
          break
        case 'checkpoint_restored':
          room = e.roomId
          break
        case 'flee_attempt':
          if (e.success && e.toRoomId) room = e.toRoomId
          break
        case 'character_spawned':
          people.set(e.characterId, { roomId: e.roomId, slotId: e.slotId, status: 'active', variant: null, name: e.name, role: e.role })
          if (!e.hostile && meetings < 2) {
            meetings++
            push(t, i, 'meeting', `Met ${e.name}`)
          }
          break
        case 'character_departed': {
          const p = people.get(e.characterId)
          if (p) Object.assign(p, { status: 'departed', roomId: null })
          break
        }
        case 'appearance_altered': {
          const p = people.get(e.characterId)
          if (!p) break
          if (e.variantKey === 'base') p.variant = null
          else if (e.drawn) p.variant = e.variantKey
          if (e.drawn && e.variantKey !== 'wounded') push(t, i, 'look', `${p.name}: ${e.description}`, { characters: present(room, [e.characterId]) })
          break
        }
        case 'room_scarred':
          if (e.drawn) {
            scars.set(e.roomId, [...(scars.get(e.roomId) ?? []), e.scarId])
            if (e.roomId === room) push(t, i, 'scar', clip(e.description, 60), { detail: e.description })
          }
          break
        case 'combat_started':
          fight = [...e.enemyIds]
          break
        case 'character_defeated': {
          const p = people.get(e.characterId)
          if (p) p.status = 'defeated'
          if (p?.role === 'boss') push(t, i, 'boss', `Defeated ${e.name}`, { characters: present(room, [], [e.characterId]) })
          break
        }
        case 'combat_ended':
          if (e.outcome === 'victory') {
            const names = e.enemyIds.map(nameOf)
            push(t, i, 'victory', `Defeated ${names.length > 2 ? `${names[0]} and others` : names.join(' and ')}`, { characters: present(room, [], e.enemyIds) })
          }
          fight = []
          break
        case 'peace_made':
          push(t, i, 'peace', `${e.name} stood down`, { characters: present(room, [e.characterId]) })
          break
        case 'player_died':
          if (e.livesLeft > 0) push(t, i, 'death', `Fell: ${e.cause}`, { characters: present(room, fight) })
          break
        case 'item_crafted':
          push(t, i, 'craft', `Made ${e.item.name}`, { itemId: e.item.id })
          break
        case 'act_advanced': {
          const act = adventure.outline.acts[e.to - 1]
          push(t, i, 'act', `Act ${e.to}${act?.title ? `: ${act.title}` : ''}`, { detail: act?.summary ?? null })
          break
        }
        case 'adventure_ended':
          push(t, i, 'ending', OUTCOME_TITLES[e.outcome], { detail: e.epilogue || adventure.ending?.summary || null })
          break
        default:
          break
      }
    })
  }
  // Rooms in the log may have been renamed/removed; drop scenes whose room is unknown.
  return out.filter((c) => c.roomId === null || !!rooms[c.roomId] || Object.keys(rooms).length === 0)
}

export interface RecapInput {
  adventure: Pick<Adventure, 'outline' | 'ending' | 'currentRoomId' | 'status'>
  /** The whole log, oldest first (an incomplete log gives approximate scenes). */
  turns: readonly TurnRecord[]
  rooms: Readonly<Record<string, Room>>
  characters: Readonly<Record<string, Character>>
}

/**
 * The key scenes of an adventure, in story order: always the opening and the ending, then the
 * highest-priority beats (act changes, a boss falling, peace made, victories, a death, scars,
 * new looks, crafts, first meetings), at most MAX_PER_KIND of a kind and one per log entry,
 * capped at `max`. Deterministic for the same input.
 */
export function selectKeyScenes(input: RecapInput, max = MAX_KEY_SCENES): KeyScene[] {
  const complete = logIsComplete(input.turns)
  const all = candidates(input.adventure, input.turns, input.rooms)

  // One scene per log entry (its highest-priority event), and one per room for repeatable kinds.
  const byEntry = new Map<number, Candidate>()
  for (const c of all) {
    const prev = byEntry.get(c.n)
    if (!prev || c.score > prev.score) byEntry.set(c.n, c)
  }
  const fixed = [...byEntry.values()].filter((c) => c.kind === 'opening' || c.kind === 'ending')
  const rest = [...byEntry.values()]
    .filter((c) => c.kind !== 'opening' && c.kind !== 'ending')
    .sort((a, b) => b.score - a.score || a.n - b.n || a.eventIndex - b.eventIndex)
  const chosen = [...fixed].slice(0, max)
  const perKind = new Map<KeySceneKind, number>()
  const seenRoomKind = new Set<string>()
  for (const c of rest) {
    if (chosen.length >= max) break
    const roomKind = `${c.kind}:${c.roomId}`
    if ((perKind.get(c.kind) ?? 0) >= MAX_PER_KIND || (c.kind !== 'act' && seenRoomKind.has(roomKind))) continue
    perKind.set(c.kind, (perKind.get(c.kind) ?? 0) + 1)
    seenRoomKind.add(roomKind)
    chosen.push(c)
  }
  let scenes: KeyScene[] = chosen
    .sort((a, b) => a.n - b.n || a.eventIndex - b.eventIndex)
    .map(({ score: _score, ...c }) => ({ ...c, approximate: !complete }))

  // Incomplete log: scene states before the window are unknown, so use the final state.
  if (!complete) scenes = scenes.map((s) => withFinalState(s, input))
  // Nothing usable in the log (e.g. it could not be read): one scene of where it ended.
  if (!scenes.length) scenes = [fallbackScene(input)]
  return scenes
}

function withFinalState(scene: KeyScene, input: RecapInput): KeyScene {
  const room = scene.roomId ? input.rooms[scene.roomId] : undefined
  return {
    ...scene,
    scarIds: room ? room.background.scars.filter((s) => s.drawn).map((s) => s.id) : scene.scarIds,
    characters: scene.characters.map((c) => {
      const final = input.characters[c.id]
      return final ? { ...c, variant: final.sprite.activeVariant, slotId: c.slotId ?? final.slotId } : c
    }),
    approximate: true,
  }
}

function fallbackScene(input: RecapInput): KeyScene {
  const roomId = input.adventure.currentRoomId
  const room = input.rooms[roomId]
  const ending = input.adventure.ending
  const chars = Object.values(input.characters)
    .filter((c) => c.roomId === roomId && c.status !== 'departed')
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, MAX_SCENE_CHARACTERS)
    .map((c) => ({ id: c.id, slotId: c.slotId, variant: c.sprite.activeVariant, fallen: c.status === 'defeated' }))
  return {
    kind: ending ? 'ending' : 'opening',
    n: 0,
    storyTurn: ending?.turn ?? 0,
    eventIndex: 0,
    roomId: room ? roomId : null,
    scarIds: room ? room.background.scars.filter((s) => s.drawn).map((s) => s.id) : [],
    characters: chars,
    itemId: null,
    caption: ending ? OUTCOME_TITLES[ending.outcome] : room ? room.name : 'The adventure',
    detail: ending?.summary ?? null,
    approximate: true,
  }
}

// ---------------------------------------------------------------- art for a scene

/** Background candidates for a scene in one orientation, newest link first (the first ready one wins). */
export function backgroundChainAt(room: Room, orientation: Orientation, scarIds: readonly string[]): string[] {
  const variant = room.background.variants[orientation]
  if (!variant) return []
  const wanted = new Set(scarIds)
  const links = variant.scars.filter((s) => wanted.has(s.scarId)).map((s) => s.assetId)
  return [...links.reverse(), variant.assetId].filter((id): id is string => !!id)
}

/** Sprite candidates for a character showing `variant` (that edit, its parents, then the base). */
export function spriteChainAt(character: Character, variant: string | null): string[] {
  const byKey = new Map(character.sprite.variants.map((v) => [v.key, v]))
  const out: string[] = []
  const seen = new Set<string>()
  let key = variant
  while (key && !seen.has(key)) {
    seen.add(key)
    const v = byKey.get(key)
    if (!v) break
    if (v.assetId) out.push(v.assetId)
    key = v.parentKey
  }
  if (character.sprite.assetId) out.push(character.sprite.assetId)
  return out
}

/**
 * Where each scene character stands, in 0–1 image coordinates of the given orientation: its
 * slot at the time if the room still has it, otherwise the first free default slot.
 */
export function scenePlacements(room: Room | null, characters: readonly SceneCharacter[], orientation: Orientation): { id: string; position: SlotPosition }[] {
  const slots = room?.slots.length ? room.slots : DEFAULT_SLOTS
  const used = new Set<string>()
  const placed: { id: string; position: SlotPosition }[] = []
  const pending: SceneCharacter[] = []
  for (const c of characters) {
    const slot = c.slotId && !used.has(c.slotId) ? slots.find((s) => s.id === c.slotId) : undefined
    if (slot) {
      used.add(slot.id)
      placed.push({ id: c.id, position: slot[orientation] })
    } else pending.push(c)
  }
  for (const c of pending) {
    const slot = slots.find((s) => !used.has(s.id))
    if (!slot) break
    used.add(slot.id)
    placed.push({ id: c.id, position: slot[orientation] })
  }
  // Keep the input order (front slots first in the defaults).
  return characters.flatMap((c) => placed.filter((p) => p.id === c.id))
}

// ---------------------------------------------------------------- stats

export interface AdventureStats {
  /** Story turns (typed or tapped inputs; direct actions and combat rounds don't count). */
  turns: number
  /** Rooms the player entered. */
  rooms: number
  /** Characters who appeared. */
  characters: number
  fights: number
  crafts: number
  deaths: number
}

/**
 * Stats for the end screen and postcard. Rooms and characters come from the final docs when
 * given (exact even with an incomplete log); fights and crafts are counted in the log.
 */
export function adventureStats(
  adventure: Pick<Adventure, 'turn' | 'player'>,
  turns: readonly TurnRecord[],
  rooms?: Readonly<Record<string, Room>>,
  characters?: Readonly<Record<string, Character>>,
): AdventureStats {
  const events = turns.flatMap((t) => t.events)
  const entered = new Set<string>()
  for (const e of events) {
    if (e.type === 'room_created' && e.fromRoomId === null) entered.add(e.roomId)
    if (e.type === 'moved') entered.add(e.toRoomId)
  }
  const met = new Set(events.flatMap((e) => (e.type === 'character_spawned' ? [e.characterId] : [])))
  const roomDocs = rooms ? Object.values(rooms) : []
  return {
    turns: adventure.turn,
    rooms: roomDocs.length ? Math.max(roomDocs.filter((r) => r.visits > 0).length, entered.size) : entered.size,
    characters: characters ? Math.max(Object.keys(characters).length, met.size) : met.size,
    fights: events.filter((e) => e.type === 'combat_started').length,
    crafts: events.filter((e) => e.type === 'item_crafted').length,
    deaths: adventure.player.deaths,
  }
}

/** The log entry that ended the adventure (its narration is the epilogue), if loaded. */
export function endingEntry(turns: readonly TurnRecord[]): TurnRecord | null {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i]!.events.some((e) => e.type === 'adventure_ended')) return turns[i]!
  return null
}
