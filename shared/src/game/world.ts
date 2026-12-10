import { z } from 'zod'
import {
  COMBAT,
  DEFAULT_SLOTS,
  HOTBAR_SIZE,
  HOTSPOT_BANDS,
  HOTSPOT_SIDE_MARGIN,
  MAX_DRAWN_SCARS_PER_ADVENTURE,
  MAX_DRAWN_SCARS_PER_ROOM,
  MAX_DRAWN_VARIANTS_PER_ADVENTURE,
  MAX_DRAWN_VARIANTS_PER_CHARACTER,
  MAX_EXITS_PER_ROOM,
  MAX_GROUND_ITEMS,
  MAX_HOTSPOTS_PER_ROOM,
  MAX_ITEMS_PER_PROPOSAL,
  PLAYER_START_GOLD,
  RULES,
  PLAYER_START_STATS,
  TEXT_LIMITS,
} from './balance'
import { SPRITE_HEIGHT } from '../assets'
import { clampItem, clampText, type ClampSink } from './budgets'
import type { AssetTarget, ImageRequest, ResolvedEvent } from './events'
import { Rng, seedRng } from './rng'
import { randomPlayerName, sanitisePlayerName } from './names'
import {
  ActOutlineSchema,
  SCHEMA_VERSION,
  type Adventure,
  type Character,
  type Exit,
  type Hotspot,
  type Item,
  type Orientation,
  type Preset,
  type Rect,
  type Room,
  type RoomScar,
  type World,
} from './state'
import { buildPrimary } from './objectives'
import { ItemProposalSchema, PrimaryProposalSchema, TOOL_SCHEMAS, type ToolArgs } from './tools'
import { clamp, cloneJson, slugify } from './util'
import { effectiveStats, wornItems } from './wear'

// ---------------------------------------------------------------- lookups

export function currentRoom(world: World): Room {
  const room = world.rooms[world.adventure.currentRoomId]
  if (!room) throw new Error(`current room ${world.adventure.currentRoomId} missing from world`)
  return room
}

export function isPresent(world: World, character: Character | undefined): character is Character {
  return !!character && character.status === 'active' && character.roomId === world.adventure.currentRoomId
}

/** Active characters in a room (default: the current one), in slot order. */
export function charactersInRoom(world: World, roomId = world.adventure.currentRoomId): Character[] {
  return Object.values(world.characters)
    .filter((c) => c.status === 'active' && c.roomId === roomId)
    .sort((a, b) => a.id.localeCompare(b.id))
}

export function hotbarIndexOf(world: World, itemId: string): number {
  return world.adventure.player.hotbar.findIndex((it) => it?.id === itemId)
}

export function hotbarItems(world: World): Item[] {
  return world.adventure.player.hotbar.filter((it): it is Item => it !== null)
}

export function firstFreeSlot(world: Pick<World, 'adventure'>): number {
  return world.adventure.player.hotbar.findIndex((it) => it === null)
}

/** M20: why something cannot go into the hotbar (on the ground it stays; M21: a trader keeps it). */
export const HANDS_FULL = `your hands are full: all ${HOTBAR_SIZE} hotbar slots are taken (drop or use something first)`

/**
 * Player defence: base + armour + agility (M22: their own plus what they wear, wear.ts
 * effectiveStats) + the best armour carried in the hotbar (items that are not worn).
 */
export function playerDefense(world: Pick<World, 'adventure'>): number {
  const p = world.adventure.player
  const s = effectiveStats(p)
  const itemArmor = bestCarriedArmor(p.hotbar)?.attributes.armor ?? 0
  const defending = world.adventure.combat?.playerDefending ? COMBAT.defendBonus : 0
  return COMBAT.baseDefense + s.armor + s.agility + itemArmor + defending
}

/** The hotbar item whose carried armour counts (the best one), or null when none gives any. */
export function bestCarriedArmor(hotbar: readonly (Item | null)[]): Item | null {
  let best: Item | null = null
  for (const it of hotbar) if (it && it.attributes.armor > (best?.attributes.armor ?? 0)) best = it
  return best
}

export function characterDefense(c: Character): number {
  return COMBAT.baseDefense + c.stats.armor + c.stats.agility
}

// ---------------------------------------------------------------- paid image edits (M6)

/** Drawn (paid) scars in one room, and across the whole adventure. */
export function drawnScarCounts(world: World, roomId: string): { room: number; adventure: number } {
  let adventure = 0
  for (const r of Object.values(world.rooms)) adventure += r.background.scars.filter((s) => s.drawn).length
  return { room: world.rooms[roomId]?.background.scars.filter((s) => s.drawn).length ?? 0, adventure }
}

/** Drawn (paid) appearance variants of one character, and across the whole adventure. */
export function drawnVariantCounts(world: World, characterId: string): { character: number; adventure: number } {
  let adventure = 0
  for (const c of Object.values(world.characters)) adventure += c.sprite.variants.filter((v) => v.drawn).length
  return { character: world.characters[characterId]?.sprite.variants.filter((v) => v.drawn).length ?? 0, adventure }
}

/** How many more scars can still be drawn in a room (0 = only text-only changes). */
export function scarEditsLeft(world: World, roomId: string): number {
  const n = drawnScarCounts(world, roomId)
  return Math.max(0, Math.min(MAX_DRAWN_SCARS_PER_ROOM - n.room, MAX_DRAWN_SCARS_PER_ADVENTURE - n.adventure))
}

/** How many more appearance changes can still be drawn for a character. */
export function variantEditsLeft(world: World, characterId: string): number {
  const n = drawnVariantCounts(world, characterId)
  return Math.max(0, Math.min(MAX_DRAWN_VARIANTS_PER_CHARACTER - n.character, MAX_DRAWN_VARIANTS_PER_ADVENTURE - n.adventure))
}

// ---------------------------------------------------------------- assets

export const BACKGROUND_ASPECT: Record<Orientation, '9:16' | '16:9'> = { portrait: '9:16', landscape: '16:9' }

/**
 * Target of the room background currently shown in an orientation (last link of that
 * orientation's chain), or null if that orientation has not been generated yet.
 */
export function currentBackgroundTarget(room: Room, orientation: Orientation): AssetTarget | null {
  const v = room.background.variants[orientation]
  if (!v) return null
  const last = v.scars.at(-1)
  return last
    ? { owner: 'room', ownerId: room.id, slot: 'scar', key: last.scarId, orientation }
    : { owner: 'room', ownerId: room.id, slot: 'background', key: null, orientation }
}

/** Target of the sprite currently shown for a character (active variant or base). */
export function currentSpriteTarget(c: Character): AssetTarget {
  return c.sprite.activeVariant
    ? { owner: 'character', ownerId: c.id, slot: 'variant', key: c.sprite.activeVariant, orientation: null }
    : { owner: 'character', ownerId: c.id, slot: 'sprite', key: null, orientation: null }
}

function findItemAnywhere(world: World, itemId: string): Item[] {
  const found: Item[] = []
  for (const it of world.adventure.player.hotbar) if (it?.id === itemId) found.push(it)
  // M22: a worn item's icon is filled in where it is worn.
  for (const { item } of wornItems(world.adventure.player)) if (item.id === itemId) found.push(item)
  for (const room of Object.values(world.rooms)) for (const it of room.groundItems) if (it.id === itemId) found.push(it)
  for (const c of Object.values(world.characters)) for (const it of c.inventory) if (it.id === itemId) found.push(it)
  return found
}

type AssetHolder = { assetId: string | null }

function holderAt(world: World, t: AssetTarget): AssetHolder[] {
  if (t.owner === 'room') {
    const room = world.rooms[t.ownerId]
    const v = room && t.orientation ? room.background.variants[t.orientation] : null
    if (!v) return []
    if (t.slot === 'background') return [v]
    if (t.slot === 'scar') return v.scars.filter((s) => s.scarId === t.key)
    return []
  }
  if (t.owner === 'character') {
    const c = world.characters[t.ownerId]
    if (!c) return []
    if (t.slot === 'sprite') return [c.sprite]
    if (t.slot === 'variant') return c.sprite.variants.filter((v) => v.key === t.key)
    return []
  }
  return t.slot === 'icon' ? findItemAnywhere(world, t.ownerId).map((it) => it.sprite) : []
}

/** Asset id stored at a target: string, null (pending), or undefined (no such target). */
export function assetIdAt(world: World, target: AssetTarget): string | null | undefined {
  const holders = holderAt(world, target)
  return holders.length ? holders[0]!.assetId : undefined
}

/**
 * Returns a copy of the world with `assetId` written at `target` (M3 calls this once it has
 * computed the asset hash). Returns null if the target no longer exists.
 */
export function withAssetId(world: World, target: AssetTarget, assetId: string): World | null {
  const copy = cloneJson(world)
  const holders = holderAt(copy, target)
  if (!holders.length) return null
  for (const h of holders) h.assetId = assetId
  return copy
}

export function scarRequest(room: Room, scar: RoomScar, orientation: Orientation, artStyle: string, parent: AssetTarget): ImageRequest {
  return {
    kind: 'room_scar',
    target: { owner: 'room', ownerId: room.id, slot: 'scar', key: scar.id, orientation },
    prompt: scar.editPrompt,
    artStyle,
    parent,
    transparent: false,
    aspectRatio: BACKGROUND_ASPECT[orientation],
  }
}

/**
 * Make sure a room has a background chain for `orientation`. If it does not, the variant is
 * initialised and requests are returned for the base image plus every scar replayed in order
 * (each scar edits the previous link). Mutates `room`; returns [] if it already existed.
 */
export function initBackgroundVariant(room: Room, orientation: Orientation, artStyle: string): ImageRequest[] {
  if (room.background.variants[orientation]) return []
  const drawn = room.background.scars.filter((s) => s.drawn)
  room.background.variants[orientation] = { assetId: null, scars: drawn.map((s) => ({ scarId: s.id, assetId: null })) }
  const requests: ImageRequest[] = [
    {
      kind: 'background',
      target: { owner: 'room', ownerId: room.id, slot: 'background', key: null, orientation },
      prompt: room.background.prompt,
      artStyle,
      parent: null,
      transparent: false,
      aspectRatio: BACKGROUND_ASPECT[orientation],
    },
  ]
  let parent: AssetTarget = requests[0]!.target
  for (const scar of drawn) {
    const req = scarRequest(room, scar, orientation, artStyle, parent)
    requests.push(req)
    parent = req.target
  }
  return requests
}

/**
 * Pure entry point for opening an adventure in an orientation outside a turn (e.g. the player
 * rotated the device): returns the world with the current room's variant initialised and the
 * image requests to enqueue (empty if nothing was missing).
 */
export function ensureOrientation(world: World, orientation: Orientation): { world: World; requests: ImageRequest[] } {
  const copy = cloneJson(world)
  const room = currentRoom(copy)
  const requests = initBackgroundVariant(room, orientation, copy.adventure.artStyle)
  return { world: requests.length ? copy : world, requests }
}

/**
 * Image requests for anything the player can currently see that has no asset id: the current
 * room's background chain in `orientation` (from the first missing link on), sprites of the
 * characters present, and icons of carried and visible items. After M3 every request gets an id
 * when it is persisted, so this only finds saves made before the image pipeline existed (or
 * data repaired by hand). Pure; apply with M3's prepareImageRequests.
 */
export function missingImageRequests(world: World, orientation: Orientation): ImageRequest[] {
  const art = world.adventure.artStyle
  const room = currentRoom(world)
  const out: ImageRequest[] = []
  const v = room.background.variants[orientation]
  if (v) {
    if (!v.assetId) {
      const copy = cloneJson(room)
      copy.background.variants[orientation] = null
      out.push(...initBackgroundVariant(copy, orientation, art))
    } else {
      let parent: AssetTarget = { owner: 'room', ownerId: room.id, slot: 'background', key: null, orientation }
      let missing = false
      for (const link of v.scars) {
        const scar = room.background.scars.find((s) => s.id === link.scarId)
        if (!scar) break
        missing ||= !link.assetId
        const req = scarRequest(room, scar, orientation, art, parent)
        if (missing) out.push(req)
        parent = req.target
      }
    }
  }
  for (const c of charactersInRoom(world)) if (!c.sprite.assetId) out.push(spriteRequest(c, art))
  const items = [...hotbarItems(world), ...room.groundItems]
  for (const it of items) if (!it.sprite.assetId) out.push(itemIconRequest(it, art))
  return out
}

export function spriteRequest(c: Character, artStyle: string): ImageRequest {
  return {
    kind: 'sprite',
    target: { owner: 'character', ownerId: c.id, slot: 'sprite', key: null, orientation: null },
    prompt: c.sprite.prompt,
    artStyle,
    parent: null,
    transparent: true,
    aspectRatio: '3:4',
  }
}

export function itemIconRequest(item: Item, artStyle: string): ImageRequest {
  return {
    kind: 'item_icon',
    target: { owner: 'item', ownerId: item.id, slot: 'icon', key: null, orientation: null },
    prompt: item.sprite.prompt,
    artStyle,
    parent: null,
    transparent: true,
    aspectRatio: '1:1',
  }
}

// ---------------------------------------------------------------- rooms

const OPPOSITE: Record<string, string> = {
  north: 'south',
  south: 'north',
  east: 'west',
  west: 'east',
  northeast: 'southwest',
  southwest: 'northeast',
  northwest: 'southeast',
  southeast: 'northwest',
  up: 'down',
  down: 'up',
  in: 'out',
  out: 'in',
  left: 'right',
  right: 'left',
  forward: 'back',
}

export function oppositeExitId(exitId: string): string {
  return OPPOSITE[exitId] ?? 'back'
}

export function exitKeyId(roomId: string, exitId: string): string {
  return `key-${roomId}-${exitId}`
}

// ---------------------------------------------------------------- hotspot coordinates

const MIN_HOTSPOT_SIZE = 0.04

function fitAxis(start: number, size: number, lo: number, hi: number): [number, number] {
  const s = Math.min(Math.max(size, MIN_HOTSPOT_SIZE), hi - lo)
  return [clamp(start, lo, hi - s), s]
}

/** Keep a rect inside the orientation's tappable band (portrait: above the phone story sheet). */
export function fitHotspotRect(rect: Rect, orientation: Orientation): Rect {
  const band = HOTSPOT_BANDS[orientation]
  const [x, w] = fitAxis(rect.x, rect.w, 0, 1)
  const [y, h] = fitAxis(rect.y, rect.h, band.top, band.bottom)
  return { x, y, w, h }
}

/**
 * Best guess of where a hotspot sits on the other orientation's picture. Both backgrounds come
 * from the same prompt but are composed independently, so this is an approximation: the
 * vertical position is mapped between the two tappable bands (portrait art keeps its lower half
 * as floor for the phone story sheet), and portrait art, being narrow, is assumed to show the
 * scene slightly pulled toward the centre. Sizes scale with the bands.
 */
export function remapRect(rect: Rect, from: Orientation, to: Orientation): Rect {
  if (from === to) return { ...rect }
  const a = HOTSPOT_BANDS[from]
  const b = HOTSPOT_BANDS[to]
  const sy = (b.bottom - b.top) / (a.bottom - a.top)
  const sx = to === 'portrait' ? HOTSPOT_BANDS.portraitXSpread : 1 / HOTSPOT_BANDS.portraitXSpread
  const cx = 0.5 + (rect.x + rect.w / 2 - 0.5) * sx
  const cy = b.top + (clamp(rect.y + rect.h / 2, a.top, a.bottom) - a.top) * sy
  const w = rect.w * sx
  const h = rect.h * sy
  return fitHotspotRect({ x: cx - w / 2, y: cy - h / 2, w, h }, to)
}

// ---------------------------------------------------------------- hotspot layout (M13)

/**
 * Smallest hotspot per orientation (0-1 of the picture). Portrait: about 44 px on a 390x844 phone
 * (the 9:16 picture is drawn about 475 px wide there), so tap areas are not grown into each other.
 */
export const HOTSPOT_MIN_SIZE: Record<Orientation, { w: number; h: number }> = { portrait: { w: 0.12, h: 0.06 }, landscape: { w: 0.07, h: 0.07 } }
/** Largest hotspot (0-1); a bigger one would hide its neighbours. */
export const HOTSPOT_MAX_SIZE = { w: 0.32, h: 0.25 } as const
/** Gap kept between two hotspots (0-1), so their outlines and labels stay apart. */
export const HOTSPOT_GAP = 0.02

/** Typical sprite width / height (3:4 sprites trimmed to the figure). */
const SPRITE_ASPECT_GUESS = 0.6

/**
 * Where a character drawn at one of the two front slots covers the picture (0-1), per orientation:
 * those slots fill first, so hotspots are nudged away from them. Sprites are drawn above hotspots,
 * so a hotspot can never cover a character; this only keeps hotspots reachable when someone stands there.
 */
export function frontSpriteZones(orientation: Orientation): Rect[] {
  const imageHOverW = orientation === 'portrait' ? 16 / 9 : 9 / 16
  return DEFAULT_SLOTS.slice(0, 2).map((slot) => {
    const pos = slot[orientation]
    const h = SPRITE_HEIGHT[orientation] * pos.scale
    const w = h * SPRITE_ASPECT_GUESS * imageHOverW
    return { x: pos.x - w / 2, y: pos.y - h, w, h }
  })
}

/** Area where `a`, grown by `gap` on every side, overlaps `b`. */
function overlapArea(a: Rect, b: Rect, gap = 0): number {
  const w = Math.min(a.x + a.w + gap, b.x + b.w) - Math.max(a.x - gap, b.x)
  const h = Math.min(a.y + a.h + gap, b.y + b.h) - Math.max(a.y - gap, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * Lay out a room's hotspots for one orientation (M13: rooms have 3-5): sizes kept between
 * HOTSPOT_MIN_SIZE and HOTSPOT_MAX_SIZE, all inside the orientation's tappable band (and clear of
 * the side margins that narrower screens crop: HOTSPOT_SIDE_MARGIN), no two
 * overlapping (HOTSPOT_GAP apart), and nudged away from where the front characters stand. Each
 * keeps its proposed place unless that clashes: then it moves to the nearest free spot (grid
 * search; the model places hotspots without seeing the picture, so positions are approximate
 * anyway), shrinking towards the tappable minimum when no clear spot fits its size. Earlier
 * hotspots keep priority. Pure and deterministic.
 */
export function arrangeHotspots(rects: readonly Rect[], orientation: Orientation): Rect[] {
  const band = HOTSPOT_BANDS[orientation]
  const min = HOTSPOT_MIN_SIZE[orientation]
  const side = HOTSPOT_SIDE_MARGIN[orientation]
  const zones = frontSpriteZones(orientation)
  const placed: Rect[] = []
  const STEP = 0.02
  const search = (raw: Rect, w: number, h: number): { rect: Rect; clash: number } => {
    const want = { x: clamp(raw.x + (raw.w - w) / 2, side, 1 - side - w), y: clamp(raw.y + (raw.h - h) / 2, band.top, band.bottom - h), w, h }
    // Overlap is a hard rule: any clear spot beats any clashing one; among clear spots, the nearest
    // to the proposal wins, with a small push off the figures.
    const score = (c: Rect): [number, number] => {
      const clash = placed.reduce((sum, p) => sum + overlapArea(c, p, HOTSPOT_GAP), 0) / (c.w * c.h)
      const behind = zones.reduce((sum, z) => sum + overlapArea(c, z), 0) / (c.w * c.h)
      return [clash, Math.hypot(c.x - want.x, c.y - want.y) + 0.1 * behind]
    }
    const better = (a: [number, number], b: [number, number]) => (Math.abs(a[0] - b[0]) > 1e-9 ? a[0] < b[0] : a[1] < b[1] - 1e-9)
    let best = want
    let bestScore = score(want)
    if (bestScore[0] > 0 || bestScore[1] > 0) {
      for (let y = band.top; y <= band.bottom - h + 1e-9; y += STEP) {
        for (let x = side; x <= 1 - side - w + 1e-9; x += STEP) {
          const c = { x, y, w, h }
          const k = score(c)
          if (better(k, bestScore)) {
            best = c
            bestScore = k
          }
        }
      }
    }
    return { rect: best, clash: bestScore[0] }
  }
  for (const raw of rects) {
    let w = clamp(raw.w, min.w, HOTSPOT_MAX_SIZE.w)
    let h = clamp(raw.h, min.h, Math.min(HOTSPOT_MAX_SIZE.h, band.bottom - band.top))
    // No clear spot at the proposed size: shrink it (never below the tappable minimum) until one is
    // found. Only a room too full even for that keeps the least overlap at the smallest size.
    let found = search(raw, w, h)
    while (found.clash > 1e-9 && (w > min.w + 1e-9 || h > min.h + 1e-9)) {
      w = Math.max(min.w, w * 0.85)
      h = Math.max(min.h, h * 0.85)
      found = search(raw, w, h)
    }
    const best = found.rect
    placed.push(round3(best))
  }
  return placed
}

const round3 = (r: Rect): Rect => ({ x: Math.round(r.x * 1000) / 1000, y: Math.round(r.y * 1000) / 1000, w: Math.round(r.w * 1000) / 1000, h: Math.round(r.h * 1000) / 1000 })

export type RoomProposal = Omit<ToolArgs<'create_room'>, 'fromExitId' | 'returnExitId' | 'returnExitLabel'>

export interface BuildRoomOptions {
  id: string
  act: 1 | 2 | 3
  turn: number
  /** Exit leading back to the room this one was entered from. */
  back: { id: string; label: string; targetRoomId: string } | null
  /** Orientation the proposed hotspot coordinates refer to. */
  orientation: Orientation
  newItemId: (name: string) => string
}

/** Build a Room from a proposal, clamping counts and coordinates. */
export function buildRoom(p: RoomProposal, opts: BuildRoomOptions, sink: ClampSink): Room {
  const exits: Exit[] = []
  if (opts.back) {
    const proposedBack = p.exits.find((e) => slugify(e.id, 40) === opts.back!.id)
    exits.push({
      id: opts.back.id,
      label: proposedBack?.label ? clampText(proposedBack.label, 80, 'returnExit.label', sink) : opts.back.label,
      targetRoomId: opts.back.targetRoomId,
      locked: false,
      keyId: null,
    })
  }
  for (const e of p.exits) {
    const id = slugify(e.id, 40)
    if (exits.some((x) => x.id === id)) continue
    if (exits.length >= MAX_EXITS_PER_ROOM) {
      sink('exits', p.exits.length, MAX_EXITS_PER_ROOM, `max ${MAX_EXITS_PER_ROOM} exits per room`)
      break
    }
    const locked = !!e.locked
    exits.push({
      id,
      label: clampText(e.label || id, 80, `exits.${id}.label`, sink),
      targetRoomId: null,
      locked,
      keyId: locked ? exitKeyId(opts.id, id) : null,
    })
  }

  const items: Item[] = []
  const proposals = p.groundItems ?? []
  if (proposals.length > MAX_ITEMS_PER_PROPOSAL) {
    sink('groundItems', proposals.length, MAX_ITEMS_PER_PROPOSAL, `max ${MAX_ITEMS_PER_PROPOSAL} items per room`)
  }
  proposals.slice(0, MAX_ITEMS_PER_PROPOSAL).forEach((ip, i) => {
    items.push(
      clampItem(
        ip,
        { id: opts.newItemId(ip.name), act: opts.act, turn: opts.turn, origin: 'world', keyId: null, prefix: `groundItems[${i}].` },
        sink,
      ),
    )
  })

  const hotspots: Hotspot[] = []
  for (const h of p.hotspots ?? []) {
    if (hotspots.length >= MAX_HOTSPOTS_PER_ROOM) {
      sink('hotspots', (p.hotspots ?? []).length, MAX_HOTSPOTS_PER_ROOM, `max ${MAX_HOTSPOTS_PER_ROOM} hotspots`)
      break
    }
    const id = slugify(h.id, 40)
    if (hotspots.some((x) => x.id === id)) continue
    const x = clamp(h.x, 0, 0.98)
    const y = clamp(h.y, 0, 0.98)
    const raw = { x, y, w: clamp(h.w, 0.02, 1 - x), h: clamp(h.h, 0.02, 1 - y) }
    if (raw.x !== h.x || raw.y !== h.y || raw.w !== h.w || raw.h !== h.h) {
      sink(`hotspots.${id}`, 'out of bounds', 'clamped to scene', 'coordinates are 0-1')
    }
    const rect = round3(fitHotspotRect(raw, opts.orientation))
    if (Math.abs(rect.y - raw.y) > 0.002 || Math.abs(rect.h - raw.h) > 0.002) {
      sink(`hotspots.${id}.y`, raw.y, rect.y, `kept inside the tappable band of the ${opts.orientation} picture`)
    }
    let kind: Hotspot['kind'] = h.kind
    let targetId: string | null = null
    if (h.kind === 'exit') {
      const exitId = slugify(h.targetId ?? h.id, 40)
      if (exits.some((e) => e.id === exitId)) targetId = exitId
      else {
        kind = 'feature'
        sink(`hotspots.${id}.kind`, 'exit', 'feature', `no exit "${exitId}" in this room`)
      }
    } else if (h.kind === 'item') {
      const key = slugify(h.targetId ?? h.label, 40)
      const match = items.find((it) => it.id === h.targetId || slugify(it.name, 40) === key)
      targetId = match ? match.id : null
    }
    // Proposed coordinates refer to the orientation in use; the other orientation gets a remapped
    // estimate (see remapRect) because its picture is only drawn if that screen shape is used.
    const other: Orientation = opts.orientation === 'portrait' ? 'landscape' : 'portrait'
    hotspots.push({
      id,
      label: clampText(h.label, 80, `hotspots.${id}.label`, sink) || id,
      kind,
      targetId,
      [opts.orientation]: rect,
      [other]: round3(remapRect(rect, opts.orientation, other)),
    } as Hotspot)
  }
  // M13: 3-5 hotspots per room, laid out so none covers another and they keep clear of the front
  // characters where they can (both orientations; the other one from the remapped estimate).
  for (const o of ['portrait', 'landscape'] as const) {
    const arranged = arrangeHotspots(
      hotspots.map((h) => h[o]),
      o,
    )
    hotspots.forEach((h, i) => (h[o] = arranged[i]!))
  }

  return {
    id: opts.id,
    name: clampText(p.name || 'Unnamed place', TEXT_LIMITS.name, 'name', sink) || 'Unnamed place',
    description: clampText(p.description, TEXT_LIMITS.roomDescription, 'description', sink),
    exits,
    hotspots,
    slots: DEFAULT_SLOTS.map((s) => ({ id: s.id, characterId: null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
    groundItems: items.slice(0, MAX_GROUND_ITEMS),
    background: {
      prompt: clampText(p.backgroundPrompt, 1000, 'backgroundPrompt', sink),
      scars: [],
      variants: { portrait: null, landscape: null },
    },
    createdTurn: opts.turn,
    createdAct: opts.act,
    visits: 0,
    usedHotspotIds: [],
  }
}

// ---------------------------------------------------------------- visited places (M20)

/**
 * Rooms the player has stood in (M20: "Ways out" marks an exit leading to one). From the first-visit
 * record (M13) plus where they are, where they came from and the checkpoint, so saves from before
 * M13 (no record) still know their way back.
 */
export function visitedRoomIds(adv: Pick<Adventure, 'currentRoomId' | 'previousRoomId' | 'checkpoint'> & Partial<Pick<Adventure, 'firstVisits'>>): Set<string> {
  const out = new Set((adv.firstVisits ?? []).map((v) => v.roomId))
  for (const id of [adv.currentRoomId, adv.previousRoomId, adv.checkpoint?.roomId, adv.checkpoint?.previousRoomId]) if (id) out.add(id)
  return out
}

// ---------------------------------------------------------------- used hotspots (M10)

/**
 * A hotspot the player can still tap. Once its own action has been taken ("I examine the rusty
 * lever") it is no longer highlighted or tappable; the player may still type the same thing.
 * Exits stay: a way out is used again and again (and is also in the room's "Ways out").
 */
export function hotspotUsable(room: Pick<Room, 'usedHotspotIds'> & Partial<Pick<Room, 'groundItems'>>, hotspot: Pick<Hotspot, 'id' | 'kind'> & Partial<Pick<Hotspot, 'targetId'>>): boolean {
  if (hotspot.kind === 'exit') return true
  if ((room.usedHotspotIds ?? []).includes(hotspot.id)) return false
  // M20: "Take the brass key" once the key is no longer lying here (picked up from the ground tray,
  // taken in a fight's loot card) would only answer "that is not on the ground here".
  if (hotspot.kind === 'item' && hotspot.targetId && room.groundItems && !room.groundItems.some((it) => it.id === hotspot.targetId)) return false
  return true
}

/** Record that the player took a hotspot's action in a room (no-op for exits and unknown ids). */
export function markHotspotUsed(world: World, roomId: string, hotspotId: string): World {
  const room = world.rooms[roomId]
  const hotspot = room?.hotspots.find((h) => h.id === hotspotId)
  if (!room || !hotspot || hotspot.kind === 'exit' || room.usedHotspotIds.includes(hotspotId)) return world
  return { ...world, rooms: { ...world.rooms, [roomId]: { ...room, usedHotspotIds: [...room.usedHotspotIds, hotspotId] } } }
}

// ---------------------------------------------------------------- new adventure

export const FirstRoomSchema = TOOL_SCHEMAS.create_room.omit({ fromExitId: true, returnExitId: true, returnExitLabel: true })

/** What the orchestrator LLM proposes when an adventure is created (M2 `createAdventure`). */
export const AdventureSetupSchema = z.object({
  title: z.string().min(1).max(200),
  outline: z.array(ActOutlineSchema).length(3).describe('Three acts: setup, confrontation, resolution'),
  playerName: z.string().max(80).optional(),
  firstRoom: FirstRoomSchema,
  startingItems: z.array(ItemProposalSchema).max(3).optional(),
  /** M11: the main quest with one milestone per act. Optional here (older callers and tests); the setup call requires it. */
  objective: PrimaryProposalSchema.optional(),
})
export type AdventureSetup = z.infer<typeof AdventureSetupSchema>

export interface CreateAdventureOptions {
  ownerUid: string
  preset: Preset
  premise: string
  artStyle: string
  /** M17: the chosen ART_STYLES id (null/absent = the preset's own style); `artStyle` is already resolved. */
  artStyleId?: string | null
  /** M17: where the adventure's media lives; new adventures always 'adventure'. */
  mediaHome?: 'global' | 'adventure'
  /** Server-chosen random seed. */
  seed: string
  nowMs: number
  /** Client's current orientation; only that background is generated. */
  orientation: Orientation
  playerName?: string
}

export interface CreatedAdventure {
  world: World
  /** room_created, checkpoint_taken, item_received and image_requested events. */
  events: ResolvedEvent[]
}

/** A draw for the random default name, from its own stream (the adventure's dice are untouched). */
function nameDraw(seed: string): () => number {
  const rng = new Rng(seedRng(`${seed}:name`))
  return () => rng.next()
}

/** Build a fresh world from an LLM-proposed setup. Pure; M2 persists the result. */
export function createAdventure(setup: AdventureSetup, opts: CreateAdventureOptions): CreatedAdventure {
  const clamps: string[] = []
  const sink: ClampSink = (f) => clamps.push(f)
  let seq = 0
  const nextId = (prefix: string, name: string) => `${prefix}-${++seq}-${slugify(name, 24)}`
  const roomId = nextId('room', setup.firstRoom.name)
  const room = buildRoom(setup.firstRoom, { id: roomId, act: 1, turn: 0, back: null, orientation: opts.orientation, newItemId: (n) => nextId('item', n) }, sink)
  room.visits = 1
  const bgRequests = initBackgroundVariant(room, opts.orientation, opts.artStyle.slice(0, 300))

  const hotbar: (Item | null)[] = Array.from({ length: HOTBAR_SIZE }, () => null)
  const startItems = (setup.startingItems ?? []).slice(0, 3).map((p, i) =>
    clampItem(p, { id: nextId('item', p.name), act: 1, turn: 0, origin: 'start', keyId: null, prefix: `startingItems[${i}].` }, sink),
  )
  startItems.forEach((it, i) => (hotbar[i] = it))

  const adventure: Adventure = {
    schemaVersion: SCHEMA_VERSION,
    ownerUid: opts.ownerUid,
    title: setup.title.slice(0, 100),
    preset: opts.preset,
    premise: opts.premise.slice(0, 1000),
    artStyle: opts.artStyle.slice(0, 300),
    artStyleId: opts.artStyleId ?? null,
    mediaHome: opts.mediaHome ?? 'adventure',
    outline: { acts: setup.outline },
    act: 1,
    turn: 0,
    actStartedTurn: 0,
    tension: RULES.long.pacing.acts[1].startTension,
    player: {
      // M12: the player's own name (already sanitised by the server), else one the premise named,
      // else a random one from the preset's list. Always sanitised: it goes into every prompt.
      name: sanitisePlayerName(opts.playerName) || sanitisePlayerName(setup.playerName) || randomPlayerName(opts.preset, nameDraw(opts.seed)),
      stats: { ...PLAYER_START_STATS, damage: { ...PLAYER_START_STATS.damage } },
      hotbar,
      gold: PLAYER_START_GOLD,
      deaths: 0,
      growth: [],
    },
    currentRoomId: roomId,
    previousRoomId: null,
    combat: null,
    checkpoint: { roomId, previousRoomId: null, turn: 0, playerHp: PLAYER_START_STATS.hp },
    status: 'active',
    ending: null,
    rng: seedRng(opts.seed),
    checkSucceededTurn: null,
    themesRequested: 0,
    objectives: [],
    // M13: new adventures play by the long rules (old saves default to legacy).
    pacingProfile: 'long',
    encounters: [],
    firstVisits: [{ roomId, turn: 0, act: 1 }],
    seq,
    createdAtMs: opts.nowMs,
    updatedAtMs: opts.nowMs,
  }
  const world: World = { adventure, rooms: { [roomId]: room }, characters: {} }
  // M11: the main quest, visible from turn one (refs to things already here bind at once).
  const primary = setup.objective ? buildPrimary(world, setup.objective) : null
  if (primary) adventure.objectives.push(primary)
  const events: CreatedAdventure['events'] = [
    { type: 'room_created', summary: `The adventure begins in ${room.name}.`, roomId, name: room.name, fromRoomId: null, exitId: null },
    { type: 'checkpoint_taken', summary: `Checkpoint: ${room.name}.`, roomId, hp: PLAYER_START_STATS.hp },
    ...bgRequests.map((request) => ({ type: 'image_requested' as const, summary: `Paint background for ${room.name}.`, request })),
    ...room.groundItems.map((it) => ({
      type: 'image_requested' as const,
      summary: `Draw icon for ${it.name}.`,
      request: itemIconRequest(it, adventure.artStyle),
    })),
    ...startItems.flatMap((it, i) => [
      {
        type: 'item_received' as const,
        summary: `${adventure.player.name} starts with ${it.name}.`,
        item: it,
        from: 'new' as const,
        fromId: null,
        slot: i,
        overflow: false,
        pricePaid: 0,
      },
      { type: 'image_requested' as const, summary: `Draw icon for ${it.name}.`, request: itemIconRequest(it, adventure.artStyle) },
    ]),
    ...(primary
      ? [
          {
            type: 'objective_updated' as const,
            summary: `The main quest: ${primary.title}.`,
            objectiveId: primary.id,
            objectiveKind: 'primary' as const,
            change: 'added' as const,
            title: primary.title,
            gateId: null,
            detail: primary.description || primary.title,
          },
        ]
      : []),
  ]
  return { world, events }
}

