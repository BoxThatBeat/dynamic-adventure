import {
  applyToolCalls,
  assetIdAt,
  createAdventure,
  currentBackgroundTarget,
  currentRoom,
  ensureOrientation,
  imageRequestsOf,
  type AssetDoc,
  type ImageRequest,
  type World,
} from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { fakeTx } from '../../test/fakeTx'
import { DAILY_IMAGE_LIMIT, MAX_ASSET_ATTEMPTS } from '../config/limits'
import { demoSetup } from '../game/demoStoryteller'
import { SetupReplySchema } from '../game/pipeline'
import { PRESET_STYLES } from '../game/prompts'
import { utcDay } from '../game/quota'
import { newAssetDoc, planImageRequests, prepareImageRequests } from './prepare'

const NOW = Date.UTC(2026, 11, 6, 12)

function created(ownerUid: string): { world: World; requests: ImageRequest[] } {
  const { opening: _o, ...setup } = SetupReplySchema.parse(demoSetup('fantasy'))
  const { world, events } = createAdventure(setup, {
    ownerUid,
    preset: 'fantasy',
    premise: '',
    artStyle: PRESET_STYLES.fantasy.artStyle,
    seed: `seed-${ownerUid}`,
    nowMs: NOW,
    orientation: 'portrait',
  })
  return { world, requests: imageRequestsOf(events) }
}

const ADV = 'adv-1'
const at = (id: string, adventureId = ADV) => `adventures/${adventureId}/assets/${id}`
const assetDocs = (docs: Map<string, Record<string, unknown>>, adventureId = ADV) =>
  [...docs.entries()].filter(([p]) => p.startsWith(`adventures/${adventureId}/assets/`)).map(([, d]) => d as unknown as AssetDoc)

describe('prepareImageRequests', () => {
  it('writes an asset id into every target and creates pending docs on a cache miss', async () => {
    const { world, requests } = created('alice')
    expect(requests.length).toBeGreaterThan(1)
    const { tx, docs } = fakeTx()
    const res = await prepareImageRequests(tx, ADV, world, requests, { nowMs: NOW })
    for (const r of requests) expect(assetIdAt(res.world, r.target)).toMatch(/^[a-f0-9]{40}$/)
    expect(assetIdAt(world, requests[0]!.target)).toBeNull() // input world untouched
    const assets = assetDocs(docs)
    expect(assets).toHaveLength(res.queued.length)
    expect(assets.every((a) => a.status === 'pending' && a.attempts === 0 && a.file === null)).toBe(true)
    const bg = assets.find((a) => a.kind === 'background')!
    expect(bg).toMatchObject({ orientation: 'portrait', aspectRatio: '9:16', transparent: false, parentId: null })
    expect(docs.get('users/alice')).toEqual({ quota: { images: { day: utcDay(NOW), count: res.queued.length } } })
    expect(res.hits).toEqual([])
  })

  it('M17: identical requests in the same adventure are hits; another adventure gets its own copy', async () => {
    const first = created('alice')
    const { tx, docs } = fakeTx()
    const a = await prepareImageRequests(tx, ADV, first.world, first.requests, { nowMs: NOW })
    // The same adventure asks again (e.g. the same item twice): nothing new, nothing charged.
    const again = fakeTx(Object.fromEntries(docs))
    const b = await prepareImageRequests(again.tx, ADV, first.world, first.requests, { nowMs: NOW })
    expect(b.queued).toEqual([])
    expect(b.hits.sort()).toEqual(a.queued.sort())
    expect(again.writes).toEqual([])
    // Another adventure (another player) with the very same prompts: drawn again, under its own path.
    const second = created('bob')
    const other = fakeTx(Object.fromEntries(docs))
    const c = await prepareImageRequests(other.tx, 'adv-2', second.world, second.requests, { nowMs: NOW })
    expect(c.hits).toEqual([])
    expect(c.queued.sort()).toEqual(a.queued.sort())
    expect(assetDocs(other.docs, 'adv-2')).toHaveLength(a.queued.length)
    expect(other.writes.every((w) => w.path.startsWith('adventures/adv-2/') || w.path === 'users/bob')).toBe(true)
    expect([...other.docs.keys()].some((k) => k.startsWith('assets/'))).toBe(false) // never the global cache
  })

  it('M17: an old save (mediaHome global) still counts a ready global picture as a hit, read-only', async () => {
    const { world: fresh, requests } = created('alice')
    const world = { ...fresh, adventure: { ...fresh.adventure, mediaHome: 'global' as const } }
    const { planned } = planImageRequests(world, requests)
    const [ready, failed] = planned
    const { tx, docs, writes } = fakeTx({
      [`assets/${ready!.id}`]: { ...newAssetDoc(ready!.id, ready!, 'pending', NOW - 1000), status: 'ready' },
      [`assets/${failed!.id}`]: { ...newAssetDoc(failed!.id, failed!, 'pending', NOW - 1000), status: 'failed', attempts: 3 },
    })
    const res = await prepareImageRequests(tx, ADV, world, requests, { nowMs: NOW })
    expect(res.hits).toEqual([ready!.id])
    expect(res.queued).toContain(failed!.id) // not ready globally: made again under the adventure
    expect(docs.get(at(failed!.id))).toMatchObject({ status: 'pending', attempts: 0 })
    expect(docs.get(at(ready!.id))).toBeUndefined()
    expect(writes.some((w) => w.path.startsWith('assets/'))).toBe(false)
    // A new adventure never looks at the global cache.
    const fresh2 = fakeTx({ [`assets/${ready!.id}`]: { ...newAssetDoc(ready!.id, ready!, 'pending', NOW - 1000), status: 'ready' } })
    const res2 = await prepareImageRequests(fresh2.tx, ADV, fresh, requests, { nowMs: NOW })
    expect(res2.hits).toEqual([])
  })

  it('charges once for duplicate requests in one batch', async () => {
    const { world, requests } = created('alice')
    const { tx, docs } = fakeTx()
    const res = await prepareImageRequests(tx, ADV, world, [...requests, ...requests], { nowMs: NOW })
    expect(res.queued.length).toBe(new Set(res.queued).size)
    expect((docs.get('users/alice')!.quota as { images: { count: number } }).images.count).toBe(res.queued.length)
  })

  it('over the daily limit: ids are still assigned, extra docs are deferred and not charged', async () => {
    const { world, requests } = created('alice')
    const { tx, docs } = fakeTx({ 'users/alice': { quota: { day: utcDay(NOW), turns: 4, images: { day: utcDay(NOW), count: DAILY_IMAGE_LIMIT - 1 } } } })
    const res = await prepareImageRequests(tx, ADV, world, requests, { nowMs: NOW })
    expect(res.queued).toHaveLength(1)
    expect(res.deferred.length).toBe(requests.length - 1)
    expect(assetDocs(docs).filter((a) => a.status === 'deferred')).toHaveLength(requests.length - 1)
    for (const r of requests) expect(assetIdAt(res.world, r.target)).toBeTruthy()
    // turn counters survive the image write (deep merge)
    expect(docs.get('users/alice')!.quota).toEqual({ day: utcDay(NOW), turns: 4, images: { day: utcDay(NOW), count: DAILY_IMAGE_LIMIT } })
  })

  it('the limit resets on a new UTC day', async () => {
    const { world, requests } = created('alice')
    const { tx } = fakeTx({ 'users/alice': { quota: { images: { day: '2026-12-05', count: DAILY_IMAGE_LIMIT } } } })
    const res = await prepareImageRequests(tx, ADV, world, requests, { nowMs: NOW })
    expect(res.deferred).toEqual([])
  })

  it('re-queues deferred and retryable failed assets (charged), leaves exhausted ones alone', async () => {
    const { world, requests } = created('alice')
    const { planned } = planImageRequests(world, requests)
    const [deferred, failed, exhausted] = planned
    const seed = (p: (typeof planned)[number], over: Partial<AssetDoc>) => ({ ...newAssetDoc(p.id, p, 'pending', NOW - 1000), ...over })
    const { tx, docs } = fakeTx({
      [at(deferred!.id)]: seed(deferred!, { status: 'deferred' }),
      [at(failed!.id)]: seed(failed!, { status: 'failed', attempts: 1, error: 'boom' }),
      [at(exhausted!.id)]: seed(exhausted!, { status: 'failed', attempts: MAX_ASSET_ATTEMPTS }),
    })
    const res = await prepareImageRequests(tx, ADV, world, requests, { nowMs: NOW })
    expect(res.queued).toEqual(expect.arrayContaining([deferred!.id, failed!.id]))
    expect(res.hits).toContain(exhausted!.id)
    expect(docs.get(at(deferred!.id))!.status).toBe('pending')
    expect(docs.get(at(failed!.id))).toMatchObject({ status: 'pending', attempts: 1, error: null })
    expect(docs.get(at(exhausted!.id))!.status).toBe('failed')
    expect((docs.get('users/alice')!.quota as { images: { count: number } }).images.count).toBe(res.queued.length)
  })
})

describe('edit chains and orientation replay', () => {
  it('a scar edits the current background: parent id = the base asset id', () => {
    const { world, requests } = created('alice')
    const base = planImageRequests(world, requests).world
    const scarred = applyToolCalls(base, [{ name: 'scar_room', args: { description: 'burnt door', editPrompt: 'scorch the door' } }], { orientation: 'portrait' })
    const scarReqs = imageRequestsOf(scarred.events)
    const { planned } = planImageRequests(scarred.world, scarReqs)
    expect(planned).toHaveLength(1)
    const baseId = assetIdAt(base, currentBackgroundTarget(currentRoom(base), 'portrait')!)
    expect(planned[0]!.key).toMatchObject({ kind: 'room_scar', parentId: baseId })
  })

  it('the other orientation is planned lazily with every scar replayed in order, each editing the previous link', () => {
    const { world, requests } = created('alice')
    let w = planImageRequests(world, requests).world
    for (const [d, p] of [
      ['cracked fountain', 'crack the fountain'],
      ['scorched ground', 'scorch the ground'],
    ]) {
      const r = applyToolCalls(w, [{ name: 'scar_room', args: { description: d!, editPrompt: p! } }], { orientation: 'portrait' })
      w = planImageRequests(r.world, imageRequestsOf(r.events)).world
    }
    expect(currentRoom(w).background.variants.landscape).toBeNull()
    const { world: rotated, requests: replay } = ensureOrientation(w, 'landscape')
    const { world: done, planned } = planImageRequests(rotated, replay)
    expect(planned.map((p) => p.key.kind)).toEqual(['background', 'room_scar', 'room_scar'])
    expect(planned.every((p) => p.key.aspectRatio === '16:9')).toBe(true)
    expect(planned[0]!.key.parentId).toBeNull()
    expect(planned[1]!.key.parentId).toBe(planned[0]!.id)
    expect(planned[2]!.key.parentId).toBe(planned[1]!.id)
    // the landscape chain is distinct from the portrait one
    const portraitIds = currentRoom(done).background.variants.portrait!
    expect([portraitIds.assetId, ...portraitIds.scars.map((s) => s.assetId)]).not.toContain(planned[0]!.id)
    expect(assetIdAt(done, currentBackgroundTarget(currentRoom(done), 'landscape')!)).toBe(planned[2]!.id)
  })

  it('a sprite variant edits the base sprite', () => {
    const { world, requests } = created('alice')
    let w = planImageRequests(world, requests).world
    const spawn = applyToolCalls(
      w,
      [{ name: 'spawn_character', args: { name: 'Guard', description: 'A guard', spritePrompt: 'tired guard', role: 'npc', hostile: false, species: 'human', personality: 'dull', goal: 'sleep', stats: { maxHp: 8, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4, bonus: 0 } } } }],
      { orientation: 'portrait' },
    )
    w = planImageRequests(spawn.world, imageRequestsOf(spawn.events)).world
    const guard = Object.values(w.characters)[0]!
    const alter = applyToolCalls(w, [{ name: 'alter_character_appearance', args: { characterId: guard.id, variantKey: 'armoured', description: 'now armoured', editPrompt: 'add plate armour' } }], {
      orientation: 'portrait',
    })
    const { planned } = planImageRequests(alter.world, imageRequestsOf(alter.events))
    expect(planned.map((p) => [p.key.kind, p.key.parentId, p.key.transparent])).toEqual([['sprite_variant', guard.sprite.assetId, true]])
  })
})
