import { AssetDocSchema, EMULATOR_PROJECT_ID, RoomSchema, assetIdAt, currentBackgroundTarget, type AssetDoc, type Orientation } from '@adventure/shared'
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

/**
 * M3 image pipeline against the Firestore and Storage emulators. Callables run in-process; the
 * generation trigger is simulated by `drain()`, which runs `runAssetJob` (the trigger's body) for
 * every pending asset, one at a time and in a fixed order, so outcomes never depend on timing.
 * Run: `npm run test:integration` (repo root).
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST
if (!firestoreHost || !storageHost) throw new Error('Firestore/Storage emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const deps = (): AssetJobDeps => ({ gemini: mock, store: firebaseAssetStore(), now: Date.now })

function req(data: unknown, uid: string): CallableRequest {
  return { data, rawRequest: {} as CallableRequest['rawRequest'], acceptsStreaming: false, auth: { uid, token: { uid } as never, rawToken: 'test' } } as CallableRequest
}

const call = {
  create: (uid: string, orientation: Orientation = 'portrait') => createAdventure.run(req({ preset: 'fantasy', orientation }, uid)),
  turn: (uid: string, adventureId: string, text: string, expectedTurn: number, orientation: Orientation = 'portrait') =>
    takeTurn.run(req({ adventureId, text, orientation, expectedTurn }, uid)),
  orient: (uid: string, adventureId: string, orientation: Orientation) => ensureOrientation.run(req({ adventureId, orientation }, uid)),
  retry: (uid: string, assetId: string) => retryAsset.run(req({ assetId }, uid)),
}

async function clearEmulators(): Promise<void> {
  const fs = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!fs.ok) throw new Error(`could not clear Firestore: ${fs.status}`)
  db() // initialises the default app
  const [files] = await getStorage().bucket(assetBucketName()).getFiles()
  await Promise.all(files.map((f) => f.delete()))
}

async function asset(id: string): Promise<AssetDoc> {
  const snap = await db().doc(`assets/${id}`).get()
  expect(snap.exists, `assets/${id}`).toBe(true)
  return AssetDocSchema.parse(snap.data())
}

async function allAssets(): Promise<AssetDoc[]> {
  return (await db().collection('assets').get()).docs.map((d) => AssetDocSchema.parse(d.data())).sort((a, b) => a.id.localeCompare(b.id))
}

/** Run the trigger body for pending assets until none are left (parents before re-queued children). */
async function drain(): Promise<string[]> {
  const ran: string[] = []
  for (let round = 0; round < 10; round++) {
    const pending = (await db().collection('assets').where('status', '==', 'pending').get()).docs.map((d) => d.id).sort()
    if (!pending.length) return ran
    for (const id of pending) {
      await runAssetJob(id, deps())
      ran.push(id)
    }
  }
  throw new Error('drain did not settle')
}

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

describe('global asset cache', () => {
  it('identical prompts across two adventures are generated once; files are public, immutable WebP', async () => {
    mock.queueText(setupReply())
    const a = await call.create('ann')
    const created = await allAssets()
    expect(created.length).toBe(5) // background + 4 item icons
    expect(created.every((x) => x.status === 'pending')).toBe(true)
    expect(await imageQuota('ann')).toBe(5)

    mock.queueText(setupReply())
    const b = await call.create('ben')
    expect((await allAssets()).length).toBe(5) // all cache hits
    expect(await imageQuota('ben')).toBe(0)
    expect(await backgroundId(b.adventureId, 'portrait')).toBe(await backgroundId(a.adventureId, 'portrait'))

    const ran = await drain()
    expect(ran).toHaveLength(5)
    expect(mock.calls.image).toHaveLength(5)
    expect(mock.calls.image.every((c) => c.imageSize === '1K')).toBe(true)
    const ready = await allAssets()
    expect(ready.every((x) => x.status === 'ready' && x.file && x.attempts === 1)).toBe(true)

    const bg = ready.find((x) => x.kind === 'background')!
    expect(bg).toMatchObject({ orientation: 'portrait', aspectRatio: '9:16', file: { width: 768, height: 1376 } })
    expect(bg.thumb).not.toBeNull()
    const icon = ready.find((x) => x.kind === 'item_icon')!
    expect(icon.keyColor).toBe('magenta')
    expect(Math.max(icon.file!.width, icon.file!.height)).toBeLessThanOrEqual(256)

    const res = await fetch(bg.file!.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(res.headers.get('cache-control')).toBe(IMMUTABLE_CACHE_CONTROL)
    expect((await (await fetch(icon.file!.url)).arrayBuffer()).byteLength).toBeGreaterThan(100)

    // the saves screen thumbnail id is on the adventure doc
    expect((await room(a.adventureId)).adventure.thumbnailAssetId).toBe(bg.id)

    // running the job again (a duplicate trigger delivery) does nothing
    expect(await runAssetJob(bg.id, deps())).toBe('skipped')
    expect(mock.calls.image).toHaveLength(5)
  })

  it('duplicate concurrent trigger deliveries generate exactly once', async () => {
    mock.queueText(setupReply())
    await call.create('dup', 'landscape') // new landscape background (icons are cache hits)
    const pending = (await allAssets()).filter((x) => x.status === 'pending')
    expect(pending.map((x) => x.kind)).toEqual(['background'])
    const results = await Promise.all([runAssetJob(pending[0]!.id, deps()), runAssetJob(pending[0]!.id, deps())])
    expect(results.sort()).toEqual(['ready', 'skipped'])
    expect(mock.calls.image).toHaveLength(1)
  })
})

describe('edit chains', () => {
  it('a scar creates a child of the base background; an edit queued before its parent waits, then follows', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('cat', 'portrait')
    // Same setup as the first test: the base background is a cache hit, already ready.
    const baseId = await backgroundId(adventureId, 'portrait')
    expect((await asset(baseId)).status).toBe('ready') // from the first test

    mock.queueText(...scarTurn('scorch the wooden gate'))
    await call.turn('cat', adventureId, 'burn the gate', 0)
    const scarId = await backgroundId(adventureId, 'portrait')
    expect(scarId).not.toBe(baseId)
    expect(await asset(scarId)).toMatchObject({ kind: 'room_scar', parentId: baseId, status: 'pending', orientation: 'portrait', aspectRatio: '9:16' })
    await drain()
    expect(mock.calls.edit).toHaveLength(1)
    expect(mock.calls.edit[0]!.prompt).toMatch(/scorch the wooden gate/)
    expect(mock.calls.edit[0]!.imageSize).toBe('1K')
    expect((await asset(scarId)).status).toBe('ready')
    expect((await room(adventureId)).adventure.thumbnailAssetId).toBe(scarId)
  })

  it('child before parent: waiting → parent ready re-queues it → ready', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('dan', 'portrait')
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
    expect(await asset(moss!)).toMatchObject({ kind: 'room_scar', parentId: crack, status: 'pending' })

    expect(await runAssetJob(moss!, deps())).toBe('waiting')
    expect((await asset(moss!)).status).toBe('waiting')
    expect(mock.calls.edit).toHaveLength(0)
    expect(await runAssetJob(crack!, deps())).toBe('ready')
    expect((await asset(moss!)).status).toBe('pending') // re-queued by its parent
    expect(await runAssetJob(moss!, deps())).toBe('ready')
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
    const docs = await Promise.all(chain.map(asset))
    expect(docs.map((d) => [d.kind, d.aspectRatio])).toEqual([
      ['background', '16:9'],
      ['room_scar', '16:9'],
      ['room_scar', '16:9'],
    ])
    expect(docs[1]!.parentId).toBe(docs[0]!.id)
    expect(docs[2]!.parentId).toBe(docs[1]!.id)
    await drain()
    expect((await Promise.all(chain.map(asset))).every((d) => d.status === 'ready')).toBe(true)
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
    expect(await backgroundId(adventureId, 'portrait')).toBe(bgId) // same content → same id (cache hit)
    const after = (await room(adventureId)).adventure
    expect(after.player.hotbar.every((it: { sprite: { assetId: string | null } } | null) => !it || !!it.sprite.assetId)).toBe(true)
    expect(await call.orient('kim', adventureId, 'portrait')).toEqual({ changed: false })
  })
})

describe('failures and retries', () => {
  it('failed generation → failed status → retry → ready; retries are bounded', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('fay', 'landscape')
    // The landscape base is cached from an earlier test: scar it to get a fresh edit.
    mock.queueText(...scarTurn('cover the gate in frost'))
    await call.turn('fay', adventureId, 'freeze', 0, 'landscape')
    const scarId = await backgroundId(adventureId, 'landscape')
    mock.queueEdit(new Error('model overloaded'))
    await drain()
    const failed = await asset(scarId)
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, claim: null })
    expect(failed.error).toMatch(/model overloaded/)

    const used = await imageQuota('fay')
    expect(await call.retry('fay', scarId)).toEqual({ result: 'queued', assetId: scarId })
    expect(await imageQuota('fay')).toBe(used + 1)
    expect(await call.retry('fay', scarId)).toEqual({ result: 'busy', assetId: null })
    await drain()
    expect(await asset(scarId)).toMatchObject({ status: 'ready', attempts: 2, error: null })

    // bounded: after MAX_ASSET_ATTEMPTS failures the retry is refused (until the cooldown)
    mock.queueText(...scarTurn('shatter the gate'))
    await call.turn('fay', adventureId, 'shatter', 1, 'landscape')
    const brittle = await backgroundId(adventureId, 'landscape')
    for (let i = 0; i < MAX_ASSET_ATTEMPTS; i++) {
      mock.queueEdit(new Error('still overloaded'))
      await drain()
      expect((await asset(brittle)).status).toBe('failed')
      const res = await call.retry('fay', brittle)
      expect(res.result).toBe(i < MAX_ASSET_ATTEMPTS - 1 ? 'queued' : 'exhausted')
    }
    expect((await asset(brittle)).attempts).toBe(MAX_ASSET_ATTEMPTS)
  })

  it('retrying an edit that waits on a failed parent re-queues the parent, and the edit follows', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('gus', 'portrait')
    mock.queueText(...scarTurn('paint the gate red'))
    await call.turn('gus', adventureId, 'paint', 0)
    mock.queueText(...scarTurn('hang a lantern on the gate'))
    await call.turn('gus', adventureId, 'hang lantern', 1)
    const { room: r } = await room(adventureId)
    const [first, second] = r.background.variants.portrait!.scars.map((s) => s.assetId!)
    // run the second edit first (waits), then fail the first
    expect(await runAssetJob(second!, deps())).toBe('waiting')
    mock.queueEdit(new Error('blocked'))
    expect(await runAssetJob(first!, deps())).toBe('failed')
    expect((await asset(second!)).status).toBe('waiting')

    expect(await call.retry('gus', second!)).toEqual({ result: 'queued', assetId: first })
    await drain()
    expect((await asset(first!)).status).toBe('ready')
    expect((await asset(second!)).status).toBe('ready')
  })
})

describe('daily image limit', () => {
  it('over the limit the game keeps going with deferred placeholders; retry works on a new day', async () => {
    const day = utcDay(Date.now())
    await db().doc('users/hal').set({ quota: { day, turns: 0, images: { day, count: DAILY_IMAGE_LIMIT - 1 } } })
    mock.queueText(setupReply())
    const { adventureId } = await call.create('hal', 'portrait')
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
    expect((await asset(moss!)).status).toBe('pending') // the last image allowed today
    expect((await asset(ivy!)).status).toBe('deferred')
    expect(await imageQuota('hal')).toBe(DAILY_IMAGE_LIMIT)

    await drain()
    expect((await asset(ivy!)).status).toBe('deferred')
    expect(mock.calls.edit).toHaveLength(1)
    expect(await call.retry('hal', ivy!)).toEqual({ result: 'daily_limit', assetId: null })

    // next UTC day: the counter resets
    await db().doc('users/hal').set({ quota: { images: { day: '2000-01-01', count: DAILY_IMAGE_LIMIT } } }, { merge: true })
    expect(await call.retry('hal', ivy!)).toEqual({ result: 'queued', assetId: ivy })
    await drain()
    expect((await asset(ivy!)).status).toBe('ready')
    expect(await imageQuota('hal')).toBe(1)
  })

  it('another player requesting a deferred asset re-queues it on their own allowance', async () => {
    const day = utcDay(Date.now())
    await db().doc('users/ida').set({ quota: { images: { day, count: DAILY_IMAGE_LIMIT } } })
    mock.queueText(setupReply())
    const { adventureId } = await call.create('ida', 'portrait')
    mock.queueText(...scarTurn('a great crack splits the road'))
    await call.turn('ida', adventureId, 'quake', 0)
    const crack = await backgroundId(adventureId, 'portrait')
    expect((await asset(crack)).status).toBe('deferred')
    expect(await imageQuota('ida')).toBe(DAILY_IMAGE_LIMIT)

    mock.queueText(setupReply())
    const other = await call.create('jon', 'portrait')
    mock.queueText(...scarTurn('a great crack splits the road'))
    await call.turn('jon', other.adventureId, 'quake', 0)
    expect(await backgroundId(other.adventureId, 'portrait')).toBe(crack)
    expect((await asset(crack)).status).toBe('pending')
    expect(await imageQuota('jon')).toBe(1)
  })
})
