import { AssetDocSchema, EMULATOR_PROJECT_ID, RoomSchema, assetIdAt, currentBackgroundTarget, storagePaths, type AssetDoc, type Orientation } from '@adventure/shared'
import { getStorage } from 'firebase-admin/storage'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { retryAsset } from '../../src/callables/assets'
import { createAdventure } from '../../src/callables/adventures'
import { ensureOrientation, takeTurn } from '../../src/callables/turns'
import { DAILY_IMAGE_LIMIT, MAX_ASSET_ATTEMPTS } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { runAssetJob, type AssetJobDeps } from '../../src/images/job'
import { IMMUTABLE_CACHE_CONTROL, assetBucketName, firebaseAssetStore } from '../../src/images/storage'
import { callableRequest } from '../request'
import { adventureAssets, drainAssets } from './media'

/**
 * M3 image pipeline against the Firestore and Storage emulators. Callables run in-process; the
 * generation trigger is simulated by `drain()`, which runs `runAssetJob` (the trigger's body) for
 * every pending asset, one at a time and in a fixed order, so outcomes never depend on timing.
 * M17: every adventure has its own pictures (adventures/{id}/assets, files under
 * media/{owner}/{adventure}/); nothing is shared between adventures.
 * Run: `npm run test:integration` (repo root).
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST
if (!firestoreHost || !storageHost) throw new Error('Firestore/Storage emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const deps = (): AssetJobDeps => ({ gemini: mock, store: firebaseAssetStore(), now: Date.now })

function req(data: unknown, uid: string): CallableRequest {
  return callableRequest(data, uid)
}

const call = {
  create: (uid: string, orientation: Orientation = 'portrait') => createAdventure.run(req({ preset: 'fantasy', orientation }, uid)),
  turn: (uid: string, adventureId: string, text: string, expectedTurn: number, orientation: Orientation = 'portrait') =>
    takeTurn.run(req({ adventureId, text, orientation, expectedTurn }, uid)),
  orient: (uid: string, adventureId: string, orientation: Orientation) => ensureOrientation.run(req({ adventureId, orientation }, uid)),
  retry: (uid: string, adventureId: string, assetId: string) => retryAsset.run(req({ adventureId, assetId }, uid)),
}

async function clearEmulators(): Promise<void> {
  const fs = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!fs.ok) throw new Error(`could not clear Firestore: ${fs.status}`)
  db() // initialises the default app
  const [files] = await getStorage().bucket(assetBucketName()).getFiles()
  await Promise.all(files.map((f) => f.delete()))
}

async function asset(adventureId: string, id: string): Promise<AssetDoc> {
  const snap = await db().doc(`adventures/${adventureId}/assets/${id}`).get()
  expect(snap.exists, `adventures/${adventureId}/assets/${id}`).toBe(true)
  return AssetDocSchema.parse(snap.data())
}

const drain = () => drainAssets(deps)

async function room(adventureId: string) {
  const adv = (await db().doc(`adventures/${adventureId}`).get()).data()!
  const snap = await db().doc(`adventures/${adventureId}/rooms/${adv.currentRoomId}`).get()
  return { adventure: adv, room: RoomSchema.parse(snap.data()) }
}

async function backgroundId(adventureId: string, orientation: Orientation): Promise<string> {
  const { room: r } = await room(adventureId)
  const target = currentBackgroundTarget(r, orientation)!
  return assetIdAt({ adventure: {} as never, rooms: { [r.id]: r }, characters: {} }, target)!
}

async function imageQuota(uid: string): Promise<number> {
  const images = (await db().doc(`users/${uid}`).get()).get('quota.images') as { day: string; count: number } | undefined
  return images?.day === utcDay(Date.now()) ? images.count : 0
}

const setupReply = () => MockGemini.textReply(JSON.stringify(demoSetup('fantasy')))
const scarTurn = (editPrompt: string) => [
  MockGemini.toolCalls([{ name: 'scar_room', args: { description: 'the gate is scorched', editPrompt } }]),
  MockGemini.textReply(''),
  MockGemini.textReply('Flames lick the gate.'),
]

beforeAll(async () => {
  await clearEmulators()
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
})

describe('per-adventure pictures (M17)', () => {
  it('identical prompts in two adventures are generated once per adventure; files live under the owner\'s adventure as immutable WebP', async () => {
    mock.queueText(setupReply())
    const a = await call.create('ann')
    const created = await adventureAssets(a.adventureId)
    expect(created.length).toBe(5) // background + 4 item icons
    expect(created.every((x) => x.status === 'pending')).toBe(true)
    expect(await imageQuota('ann')).toBe(5)
    expect((await db().collection('assets').get()).size).toBe(0) // nothing global

    mock.queueText(setupReply())
    const b = await call.create('ben')
    // No sharing between adventures: ben's adventure gets (and pays for) its own pictures.
    expect((await adventureAssets(b.adventureId)).length).toBe(5)
    expect(await imageQuota('ben')).toBe(5)
    // Same content, same id: the id is a content hash; the adventure keeps them apart.
    expect(await backgroundId(b.adventureId, 'portrait')).toBe(await backgroundId(a.adventureId, 'portrait'))

    const ran = await drain()
    expect(ran).toHaveLength(10)
    expect(mock.calls.image).toHaveLength(10)
    expect(mock.calls.image.every((c) => c.imageSize === '1K')).toBe(true)
    const ready = await adventureAssets(a.adventureId)
    expect(ready.every((x) => x.status === 'ready' && x.file && x.attempts === 1)).toBe(true)

    const bg = ready.find((x) => x.kind === 'background')!
    expect(bg).toMatchObject({ orientation: 'portrait', aspectRatio: '9:16', file: { width: 768, height: 1376 } })
    expect(bg.file!.path).toBe(storagePaths.image('ann', a.adventureId, bg.id))
    expect(bg.file!.path).toBe(`media/ann/${a.adventureId}/images/${bg.id}.webp`)
    expect(bg.thumb!.path).toBe(`media/ann/${a.adventureId}/images/${bg.id}-thumb.webp`)
    const icon = ready.find((x) => x.kind === 'item_icon')!
    expect(icon.keyColor).toBe('magenta')
    expect(Math.max(icon.file!.width, icon.file!.height)).toBeLessThanOrEqual(256)
    const bens = (await adventureAssets(b.adventureId)).find((x) => x.kind === 'background')!
    expect(bens.file!.path).toBe(`media/ben/${b.adventureId}/images/${bg.id}.webp`)

    const res = await fetch(bg.file!.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(res.headers.get('cache-control')).toBe(IMMUTABLE_CACHE_CONTROL)
    expect((await (await fetch(icon.file!.url)).arrayBuffer()).byteLength).toBeGreaterThan(100)
    // Nothing is written to the old global places.
    const [legacy] = await getStorage().bucket(assetBucketName()).getFiles({ prefix: 'assets/' })
    expect(legacy).toEqual([])

    // the saves screen thumbnail id is on the adventure doc
    expect((await room(a.adventureId)).adventure.thumbnailAssetId).toBe(bg.id)

    // running the job again (a duplicate trigger delivery) does nothing
    expect(await runAssetJob(a.adventureId, bg.id, deps())).toBe('skipped')
    expect(mock.calls.image).toHaveLength(10)
  })

  it('duplicate concurrent trigger deliveries generate exactly once', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('dup', 'landscape')
    const bg = (await adventureAssets(adventureId)).find((x) => x.kind === 'background')!
    expect(bg.status).toBe('pending')
    const results = await Promise.all([runAssetJob(adventureId, bg.id, deps()), runAssetJob(adventureId, bg.id, deps())])
    expect(results.sort()).toEqual(['ready', 'skipped'])
    expect(mock.calls.image).toHaveLength(1)
  })
})

describe('edit chains', () => {
  it('a scar creates a child of the base background; an edit queued before its parent waits, then follows', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('cat', 'portrait')
    await drain()
    mock.reset()
    const baseId = await backgroundId(adventureId, 'portrait')
    expect((await asset(adventureId, baseId)).status).toBe('ready')

    mock.queueText(...scarTurn('scorch the wooden gate'))
    await call.turn('cat', adventureId, 'burn the gate', 0)
    const scarId = await backgroundId(adventureId, 'portrait')
    expect(scarId).not.toBe(baseId)
    expect(await asset(adventureId, scarId)).toMatchObject({ kind: 'room_scar', parentId: baseId, status: 'pending', orientation: 'portrait', aspectRatio: '9:16' })
    await drain()
    expect(mock.calls.edit).toHaveLength(1)
    expect(mock.calls.edit[0]!.prompt).toMatch(/scorch the wooden gate/)
    expect(mock.calls.edit[0]!.imageSize).toBe('1K')
    expect((await asset(adventureId, scarId)).status).toBe('ready')
    expect((await room(adventureId)).adventure.thumbnailAssetId).toBe(scarId)
    // The edit's source (the raw model output) is kept under the adventure, never global.
    const [sources] = await getStorage().bucket(assetBucketName()).getFiles({ prefix: `media/cat/${adventureId}/sources/` })
    for (const id of [baseId, scarId]) expect(sources.map((f) => f.name)).toContain(`media/cat/${adventureId}/sources/${id}`)
    expect(await getStorage().bucket(assetBucketName()).getFiles({ prefix: 'asset-sources/' }).then(([f]) => f)).toEqual([])
  })

  it('child before parent: waiting → parent ready re-queues it → ready', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('dan', 'portrait')
    await drain() // the base background
    mock.reset()
    mock.queueText(
      MockGemini.toolCalls([
        { name: 'scar_room', args: { description: 'cracked', editPrompt: 'crack the stones' } },
        { name: 'scar_room', args: { description: 'mossy', editPrompt: 'moss in the cracks' } },
      ]),
      MockGemini.textReply(''),
      MockGemini.textReply('Time passes.'),
    )
    await call.turn('dan', adventureId, 'smash', 0)
    const { room: r } = await room(adventureId)
    const [crack, moss] = r.background.variants.portrait!.scars.map((s) => s.assetId!)
    expect(await asset(adventureId, moss!)).toMatchObject({ kind: 'room_scar', parentId: crack, status: 'pending' })

    expect(await runAssetJob(adventureId, moss!, deps())).toBe('waiting')
    expect((await asset(adventureId, moss!)).status).toBe('waiting')
    expect(mock.calls.edit).toHaveLength(0)
    expect(await runAssetJob(adventureId, crack!, deps())).toBe('ready')
    expect((await asset(adventureId, moss!)).status).toBe('pending') // re-queued by its parent
    expect(await runAssetJob(adventureId, moss!, deps())).toBe('ready')
    expect(mock.calls.edit.map((c) => c.prompt.match(/crack the stones|moss in the cracks/)?.[0])).toEqual(['crack the stones', 'moss in the cracks'])
  })

  it('second orientation is generated lazily with every scar replayed in order', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('eve', 'portrait')
    mock.queueText(...scarTurn('scorch the gate'))
    await call.turn('eve', adventureId, 'burn it', 0)
    mock.queueText(
      MockGemini.toolCalls([{ name: 'scar_room', args: { description: 'flooded', editPrompt: 'flood the ground with water' } }]),
      MockGemini.textReply(''),
      MockGemini.textReply('Water rises.'),
    )
    await call.turn('eve', adventureId, 'flood it', 1)
    await drain()
    const before = (await room(adventureId)).room
    expect(before.background.variants.landscape).toBeNull()
    expect(before.background.variants.portrait!.scars).toHaveLength(2)
    mock.reset()

    expect(await call.orient('eve', adventureId, 'landscape')).toEqual({ changed: true })
    expect(await call.orient('eve', adventureId, 'landscape')).toEqual({ changed: false })
    const after = (await room(adventureId)).room
    const land = after.background.variants.landscape!
    const chain = [land.assetId!, ...land.scars.map((s) => s.assetId!)]
    expect(chain).toHaveLength(3)
    const docs = await Promise.all(chain.map((id) => asset(adventureId, id)))
    expect(docs.map((d) => [d.kind, d.aspectRatio])).toEqual([
      ['background', '16:9'],
      ['room_scar', '16:9'],
      ['room_scar', '16:9'],
    ])
    expect(docs[1]!.parentId).toBe(docs[0]!.id)
    expect(docs[2]!.parentId).toBe(docs[1]!.id)
    await drain()
    expect((await Promise.all(chain.map((id) => asset(adventureId, id)))).every((d) => d.status === 'ready')).toBe(true)
    expect(mock.calls.edit.map((c) => /flood/.test(c.prompt))).toEqual([false, true]) // replayed in order
    expect((await room(adventureId)).adventure.thumbnailAssetId).toBe(chain[2])
  })
})

describe('saves from before M3', () => {
  it('ensureOrientation fills in visible images that never got an asset id', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('kim', 'portrait')
    const { room: r, adventure: adv } = await room(adventureId)
    const bgId = r.background.variants.portrait!.assetId
    // strip ids like an M2-era save
    r.background.variants.portrait!.assetId = null
    adv.player.hotbar = adv.player.hotbar.map((it: { sprite: { assetId: string | null } } | null) => (it ? { ...it, sprite: { ...it.sprite, assetId: null } } : null))
    await db().doc(`adventures/${adventureId}/rooms/${r.id}`).set(r)
    await db().doc(`adventures/${adventureId}`).set(adv)
    expect(await call.orient('kim', adventureId, 'portrait')).toEqual({ changed: true })
    expect(await backgroundId(adventureId, 'portrait')).toBe(bgId) // same content → same id (this adventure's own copy)
    const after = (await room(adventureId)).adventure
    expect(after.player.hotbar.every((it: { sprite: { assetId: string | null } } | null) => !it || !!it.sprite.assetId)).toBe(true)
    expect(await call.orient('kim', adventureId, 'portrait')).toEqual({ changed: false })
  })
})

describe('failures and retries', () => {
  it('failed generation → failed status → retry → ready; retries are bounded', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('fay', 'landscape')
    await drain()
    mock.reset()
    mock.queueText(...scarTurn('cover the gate in frost'))
    await call.turn('fay', adventureId, 'freeze', 0, 'landscape')
    const scarId = await backgroundId(adventureId, 'landscape')
    mock.queueEdit(new Error('model overloaded'))
    await drain()
    const failed = await asset(adventureId, scarId)
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, claim: null })
    expect(failed.error).toMatch(/model overloaded/)

    const used = await imageQuota('fay')
    expect(await call.retry('fay', adventureId, scarId)).toEqual({ result: 'queued', assetId: scarId })
    expect(await imageQuota('fay')).toBe(used + 1)
    expect(await call.retry('fay', adventureId, scarId)).toEqual({ result: 'busy', assetId: null })
    await drain()
    expect(await asset(adventureId, scarId)).toMatchObject({ status: 'ready', attempts: 2, error: null })

    // bounded: after MAX_ASSET_ATTEMPTS failures the retry is refused (until the cooldown)
    mock.queueText(...scarTurn('shatter the gate'))
    await call.turn('fay', adventureId, 'shatter', 1, 'landscape')
    const brittle = await backgroundId(adventureId, 'landscape')
    for (let i = 0; i < MAX_ASSET_ATTEMPTS; i++) {
      mock.queueEdit(new Error('still overloaded'))
      await drain()
      expect((await asset(adventureId, brittle)).status).toBe('failed')
      const res = await call.retry('fay', adventureId, brittle)
      expect(res.result).toBe(i < MAX_ASSET_ATTEMPTS - 1 ? 'queued' : 'exhausted')
    }
    expect((await asset(adventureId, brittle)).attempts).toBe(MAX_ASSET_ATTEMPTS)
  })

  it('retrying an edit that waits on a failed parent re-queues the parent, and the edit follows', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('gus', 'portrait')
    await drain()
    mock.reset()
    mock.queueText(...scarTurn('paint the gate red'))
    await call.turn('gus', adventureId, 'paint', 0)
    mock.queueText(...scarTurn('hang a lantern on the gate'))
    await call.turn('gus', adventureId, 'hang lantern', 1)
    const { room: r } = await room(adventureId)
    const [first, second] = r.background.variants.portrait!.scars.map((s) => s.assetId!)
    // run the second edit first (waits), then fail the first
    expect(await runAssetJob(adventureId, second!, deps())).toBe('waiting')
    mock.queueEdit(new Error('blocked'))
    expect(await runAssetJob(adventureId, first!, deps())).toBe('failed')
    expect((await asset(adventureId, second!)).status).toBe('waiting')

    // Only the owner may retry.
    await expect(call.retry('fay', adventureId, second!)).rejects.toMatchObject({ code: 'permission-denied' })
    expect(await call.retry('gus', adventureId, second!)).toEqual({ result: 'queued', assetId: first })
    await drain()
    expect((await asset(adventureId, first!)).status).toBe('ready')
    expect((await asset(adventureId, second!)).status).toBe('ready')
  })
})

describe('daily image limit', () => {
  it('over the limit the game keeps going with deferred placeholders; retry works on a new day', async () => {
    const day = utcDay(Date.now())
    mock.queueText(setupReply())
    const { adventureId } = await call.create('hal', 'portrait')
    await drain()
    mock.reset()
    await db().doc('users/hal').set({ quota: { day, turns: 0, images: { day, count: DAILY_IMAGE_LIMIT - 1 } } })
    mock.queueText(
      MockGemini.toolCalls([
        { name: 'scar_room', args: { description: 'mossy', editPrompt: 'cover the gate in moss' } },
        { name: 'scar_room', args: { description: 'ivy', editPrompt: 'grow ivy over the walls' } },
      ]),
      MockGemini.textReply(''),
      MockGemini.textReply('Green things grow.'),
    )
    const turn = await call.turn('hal', adventureId, 'wait a long time', 0)
    expect(turn.turn).toBe(1) // the turn itself succeeds
    const { room: r } = await room(adventureId)
    const [moss, ivy] = r.background.variants.portrait!.scars.map((s) => s.assetId!)
    expect((await asset(adventureId, moss!)).status).toBe('pending') // the last image allowed today
    expect((await asset(adventureId, ivy!)).status).toBe('deferred')
    expect(await imageQuota('hal')).toBe(DAILY_IMAGE_LIMIT)

    await drain()
    expect((await asset(adventureId, ivy!)).status).toBe('deferred')
    expect(mock.calls.edit).toHaveLength(1)
    expect(await call.retry('hal', adventureId, ivy!)).toEqual({ result: 'daily_limit', assetId: null })

    // next UTC day: the counter resets
    await db().doc('users/hal').set({ quota: { images: { day: '2000-01-01', count: DAILY_IMAGE_LIMIT } } }, { merge: true })
    expect(await call.retry('hal', adventureId, ivy!)).toEqual({ result: 'queued', assetId: ivy })
    await drain()
    expect((await asset(adventureId, ivy!)).status).toBe('ready')
    expect(await imageQuota('hal')).toBe(1)
  })

  it('M17: another adventure never shares a deferred picture: the same scar there is its own copy on its own allowance', async () => {
    const day = utcDay(Date.now())
    await db().doc('users/ida').set({ quota: { images: { day, count: DAILY_IMAGE_LIMIT } } })
    mock.queueText(setupReply())
    const { adventureId } = await call.create('ida', 'portrait')
    mock.queueText(...scarTurn('a great crack splits the road'))
    await call.turn('ida', adventureId, 'quake', 0)
    const crack = await backgroundId(adventureId, 'portrait')
    expect((await asset(adventureId, crack)).status).toBe('deferred')
    expect(await imageQuota('ida')).toBe(DAILY_IMAGE_LIMIT)

    mock.queueText(setupReply())
    const other = await call.create('jon', 'portrait')
    mock.queueText(...scarTurn('a great crack splits the road'))
    await call.turn('jon', other.adventureId, 'quake', 0)
    expect(await backgroundId(other.adventureId, 'portrait')).toBe(crack)
    expect((await asset(other.adventureId, crack)).status).toBe('pending')
    expect((await asset(adventureId, crack)).status).toBe('deferred') // ida's stays hers
    expect(await imageQuota('jon')).toBe(6) // 5 at setup + the scar
  })
})
