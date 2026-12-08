import { describe, expect, it } from 'vitest'
import {
  HOTSPOT_MAX_SIZE,
  HOTSPOT_SIDE_MARGIN,
  applyToolCalls,
  assetIdAt,
  currentBackgroundTarget,
  currentRoom,
  ensureOrientation,
  imageRequestsOf,
  missingImageRequests,
  withAssetId,
} from '../index'
import { newWorld, ok } from './fixtures'

describe('per-orientation backgrounds', () => {
  it('generates only the orientation in use', () => {
    const w = newWorld()
    const room = currentRoom(w)
    expect(room.background.variants.landscape).toEqual({ assetId: null, scars: [] })
    expect(room.background.variants.portrait).toBeNull()
    const r = applyToolCalls(
      w,
      [{ name: 'create_room', args: { fromExitId: 'north', name: 'Lane', description: '', backgroundPrompt: 'lane', exits: [], hotspots: [{ id: 'gate', label: 'Gate', kind: 'feature', x: 0.1, y: 0.2, w: 0.3, h: 0.25 }] } }],
      { orientation: 'portrait' },
    )
    const lane = Object.values(r.world.rooms).find((x) => x.name === 'Lane')!
    const bg = imageRequestsOf(r.events).filter((q) => q.kind === 'background')
    // the new room, plus the current room's portrait variant (lazily, since the client is portrait)
    expect(bg.map((q) => q.target.ownerId).sort()).toEqual([lane.id, w.adventure.currentRoomId].sort())
    expect(bg.every((q) => q.aspectRatio === '9:16' && q.target.orientation === 'portrait')).toBe(true)
    expect(lane.background.variants).toMatchObject({ portrait: { assetId: null }, landscape: null })
    // Proposed for portrait (the client's orientation); landscape gets a remapped estimate.
    const spot = lane.hotspots[0]!
    expect(spot.portrait).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.25 })
    // Remapped to x 0.063, then kept off the cropped side margin (M13).
    expect(spot.landscape.x).toBeCloseTo(HOTSPOT_SIDE_MARGIN.landscape, 2)
    // The remapped rect is taller than HOTSPOT_MAX_SIZE allows (M13), so it is cut down around its centre.
    expect(spot.landscape.y).toBeCloseTo(0.311, 2)
    expect(spot.landscape.h).toBe(HOTSPOT_MAX_SIZE.h)
    expect(lane.slots[0]!.portrait).not.toEqual(lane.slots[0]!.landscape)
  })

  it('scars only generated orientations, then replays every scar when the other is first shown', () => {
    let w = ok(newWorld(), [
      { name: 'scar_room', args: { description: 'fountain cracked', editPrompt: 'crack the fountain' } },
      { name: 'scar_room', args: { description: 'scorched ground', editPrompt: 'scorch the ground' } },
    ]).world
    const room = currentRoom(w)
    expect(room.background.scars.map((s) => s.id)).toEqual(['scar-1', 'scar-2'])
    expect(room.background.variants.landscape!.scars.map((s) => s.scarId)).toEqual(['scar-1', 'scar-2'])
    expect(room.background.variants.portrait).toBeNull()

    const { world: rotated, requests } = ensureOrientation(w, 'portrait')
    expect(requests.map((q) => [q.kind, q.target.key, q.parent?.key ?? null])).toEqual([
      ['background', null, null],
      ['room_scar', 'scar-1', null],
      ['room_scar', 'scar-2', 'scar-1'],
    ])
    expect(requests.every((q) => q.target.orientation === 'portrait' && q.aspectRatio === '9:16')).toBe(true)
    expect(requests[1]!.parent).toEqual({ owner: 'room', ownerId: room.id, slot: 'background', key: null, orientation: 'portrait' })
    expect(ensureOrientation(rotated, 'portrait').requests).toEqual([])

    // a new scar now edits both chains, each from its own latest link
    w = ok(rotated, { name: 'scar_room', args: { description: 'flooded', editPrompt: 'flood' } }).world
    const reqs = imageRequestsOf(ok(rotated, { name: 'scar_room', args: { description: 'flooded', editPrompt: 'flood' } }).events)
    expect(reqs.map((q) => [q.target.orientation, q.parent?.key])).toEqual([
      ['portrait', 'scar-2'],
      ['landscape', 'scar-2'],
    ])
    expect(currentBackgroundTarget(currentRoom(w), 'portrait')).toMatchObject({ slot: 'scar', key: 'scar-3' })
  })

  it('a turn in a new orientation lazily requests the current room background', () => {
    const w = newWorld()
    const r = applyToolCalls(w, [], { orientation: 'portrait' })
    expect(imageRequestsOf(r.events).map((q) => q.target.orientation)).toEqual(['portrait'])
    expect(r.changed.rooms).toEqual([w.adventure.currentRoomId])
  })

  it('writes asset ids back to targets', () => {
    const w = newWorld()
    const target = currentBackgroundTarget(currentRoom(w), 'landscape')!
    expect(assetIdAt(w, target)).toBeNull()
    const filled = withAssetId(w, target, 'asset-abc')!
    expect(assetIdAt(filled, target)).toBe('asset-abc')
    expect(assetIdAt(w, target)).toBeNull()
    expect(withAssetId(w, { ...target, orientation: 'portrait' }, 'x')).toBeNull()
    const sword = w.adventure.player.hotbar[0]!
    const icon = { owner: 'item' as const, ownerId: sword.id, slot: 'icon' as const, key: null, orientation: null }
    expect(assetIdAt(withAssetId(w, icon, 'icon-1')!, icon)).toBe('icon-1')
  })
})

describe('missingImageRequests (pre-M3 saves)', () => {
  it('finds everything visible without an asset id, chaining from the first missing link', () => {
    let w = ok(newWorld(), { name: 'scar_room', args: { description: 'cracked', editPrompt: 'crack it' } }).world
    const all = missingImageRequests(w, 'landscape')
    expect(all.filter((q) => q.target.owner === 'room').map((q) => q.kind)).toEqual(['background', 'room_scar'])
    expect(all.filter((q) => q.kind === 'item_icon').length).toBeGreaterThan(0)
    expect(missingImageRequests(w, 'portrait').filter((q) => q.target.owner === 'room')).toEqual([]) // not shown in portrait yet

    const base = currentBackgroundTarget(currentRoom(w), 'landscape')!
    w = withAssetId(w, { ...base, slot: 'background', key: null }, 'base-id')!
    const rest = missingImageRequests(w, 'landscape').filter((q) => q.target.owner === 'room')
    expect(rest.map((q) => [q.kind, q.parent?.slot])).toEqual([['room_scar', 'background']])
    for (const q of missingImageRequests(w, 'landscape')) w = withAssetId(w, q.target, `id-${q.target.ownerId}-${q.target.key}`) ?? w
    expect(missingImageRequests(w, 'landscape')).toEqual([])
  })
})
