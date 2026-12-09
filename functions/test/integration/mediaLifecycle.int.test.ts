import { AssetDocSchema, EMULATOR_PROJECT_ID, RoomSchema, storagePaths, type AssetDoc, type Orientation } from '@adventure/shared'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { getStorage } from 'firebase-admin/storage'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure, deleteAdventure, deleteAdventureFully } from '../../src/callables/adventures'
import { retryAsset } from '../../src/callables/assets'
import { takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { runAssetJob, type AssetJobDeps } from '../../src/images/job'
import { DELETE_PAGE_SIZE, assetBucketName, firebaseAssetStore, type AssetFileStore } from '../../src/images/storage'
import { callableRequest } from '../request'
import { adventureAssets, drainAssets } from './media'

/**
 * M17: per-adventure media over its whole life, against the Firestore and Storage emulators:
 * deleting a save removes every document and every file it owns (paged, safe to repeat, also when
 * a picture finishes while the save is being deleted), and a save from before M17 keeps reading
 * its global pictures, read-only, and never takes them with it when deleted.
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) throw new Error('Firestore/Storage emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const deps = (store: AssetFileStore = firebaseAssetStore()): AssetJobDeps => ({ gemini: mock, store, now: Date.now })
const ORIENTATION: Orientation = 'portrait'
const bucket = () => getStorage().bucket(assetBucketName())
const files = async (prefix: string) => (await bucket().getFiles({ prefix }))[0].map((f) => f.name).sort()

const call = {
  create: async (uid: string) => {
    mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy', ORIENTATION))))
    return (await createAdventure.run(callableRequest({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
  },
  turn: async (uid: string, adventureId: string, text: string) =>
    takeTurn.run(callableRequest({ adventureId, text, orientation: ORIENTATION, expectedTurn: ((await db().doc(`adventures/${adventureId}`).get()).get('turn') as number) ?? 0 }, uid)),
  remove: (uid: string, adventureId: string) => deleteAdventure.run(callableRequest({ adventureId }, uid)),
}
const scarTurn = (editPrompt: string) => [
  MockGemini.toolCalls([{ name: 'scar_room', args: { description: 'the gate is scorched', editPrompt } }]),
  MockGemini.textReply(''),
  MockGemini.textReply('Flames lick the gate.'),
]

/** Everything stored under an adventure doc, at any depth. */
async function everythingUnder(adventureId: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (ref: FirebaseFirestore.DocumentReference): Promise<void> => {
    for (const col of await ref.listCollections()) {
      for (const d of await col.listDocuments()) {
        out.push(d.path)
        await walk(d)
      }
    }
  }
  const root = db().doc(`adventures/${adventureId}`)
  if ((await root.get()).exists) out.push(root.path)
  await walk(root)
  return out
}

async function backgroundOf(adventureId: string): Promise<string> {
  const adv = (await db().doc(`adventures/${adventureId}`).get()).data()!
  const room = RoomSchema.parse((await db().doc(`adventures/${adventureId}/rooms/${adv.currentRoomId}`).get()).data())
  const v = room.background.variants.portrait!
  return v.scars.at(-1)?.assetId ?? v.assetId!
}

beforeAll(async () => {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear Firestore: ${res.status}`)
  db()
  const [all] = await bucket().getFiles()
  await Promise.all(all.map((f) => f.delete()))
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
})

describe('deleting a save (M17)', () => {
  it('removes every document and every file of that adventure, and nothing of another one', async () => {
    const uid = 'del-all'
    const id = await call.create(uid)
    const keep = await call.create(uid)
    mock.queueText(...scarTurn('scorch the gate'))
    await call.turn(uid, id, 'burn the gate')
    await drainAssets(() => deps())
    // A voice clip, a theme, a recipe and the storybook, as the game would leave them.
    await db().doc(`adventures/${id}/ttsClips/${'a'.repeat(40)}`).set({ status: 'ready' })
    await db().doc(`adventures/${id}/themes/${'b'.repeat(40)}`).set({ status: 'ready' })
    await db().doc(`adventures/${id}/recipes/x__y`).set({ result: null })
    await db().doc(`adventures/${id}/storybook/book`).set({ status: 'ready' })
    await bucket().file(storagePaths.voice(uid, id, 'a'.repeat(40))).save(Buffer.from('mp3'))
    await bucket().file(storagePaths.theme(uid, id, 'b'.repeat(40))).save(Buffer.from('mp3'))
    const prefix = storagePaths.adventurePrefix(uid, id)
    expect(prefix).toBe(`media/${uid}/${id}/`)
    const before = await files(prefix)
    expect(before.some((f) => f.startsWith(`${prefix}images/`))).toBe(true)
    expect(before.some((f) => f.startsWith(`${prefix}sources/`))).toBe(true)
    expect(before).toContain(`${prefix}voice/${'a'.repeat(40)}.mp3`)
    expect(before).toContain(`${prefix}themes/${'b'.repeat(40)}.mp3`)
    const kept = { docs: await everythingUnder(keep), files: await files(storagePaths.adventurePrefix(uid, keep)) }
    expect(kept.files.length).toBeGreaterThan(0)

    await expect(call.remove(uid, id)).resolves.toEqual({ ok: true })
    expect(await everythingUnder(id)).toEqual([])
    expect(await files(prefix)).toEqual([])
    expect(await everythingUnder(keep)).toEqual(kept.docs)
    expect(await files(storagePaths.adventurePrefix(uid, keep))).toEqual(kept.files)
    // Another player cannot delete it; deleting a deleted save again is fine.
    await expect(call.remove('someone-else', keep)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call.remove(uid, id)).resolves.toEqual({ ok: true })
  })

  it('deletes files page by page (more than one page)', async () => {
    const uid = 'del-paged'
    const id = await call.create(uid)
    const n = DELETE_PAGE_SIZE + 25
    await Promise.all(Array.from({ length: n }, (_, i) => bucket().file(storagePaths.voice(uid, id, i.toString(16).padStart(40, '0'))).save(Buffer.from('x'))))
    expect((await files(`media/${uid}/${id}/voice/`)).length).toBe(n)
    await call.remove(uid, id)
    expect(await files(`media/${uid}/${id}/`)).toEqual([])
    expect(await everythingUnder(id)).toEqual([])
  })

  it('a delete that failed half-way leaves the save closed; deleting again finishes it', async () => {
    const uid = 'del-retry'
    const id = await call.create(uid)
    await drainAssets(() => deps())
    const failing: Pick<AssetFileStore, 'removePrefix'> = {
      removePrefix: () => Promise.reject(new Error('storage unavailable')),
    }
    await expect(deleteAdventureFully(id, uid, failing)).rejects.toThrow('storage unavailable')
    // Half-way: the documents under it are gone, the files and the (marked) save doc remain.
    const doc = await db().doc(`adventures/${id}`).get()
    expect(doc.exists).toBe(true)
    expect(doc.get('deletingAtMs')).toEqual(expect.any(Number))
    expect((await files(`media/${uid}/${id}/`)).length).toBeGreaterThan(0)
    // Nothing can be played or retried in it meanwhile.
    await expect(call.turn(uid, id, 'look')).rejects.toMatchObject({ code: 'not-found' })
    const someAsset = (await bucket().getFiles({ prefix: `media/${uid}/${id}/images/` }))[0][0]!.name.split('/').pop()!.replace(/(-thumb)?\.webp$/, '')
    await expect(retryAsset.run(callableRequest({ adventureId: id, assetId: someAsset }, uid))).rejects.toMatchObject({ code: 'not-found' })

    await expect(call.remove(uid, id)).resolves.toEqual({ ok: true })
    expect(await everythingUnder(id)).toEqual([])
    expect(await files(`media/${uid}/${id}/`)).toEqual([])
  })

  it('a picture that finishes while its save is being deleted leaves nothing behind', async () => {
    const uid = 'del-race'
    const id = await call.create(uid)
    const [pending] = (await adventureAssets(id)).filter((a) => a.status === 'pending')
    const real = firebaseAssetStore()
    let deleted = false
    // The save is deleted between the model's answer and the upload.
    const racing: AssetFileStore = {
      ...real,
      savePublic: async (path, data, type) => {
        if (!deleted) {
          deleted = true
          await call.remove(uid, id)
        }
        return real.savePublic(path, data, type)
      },
    }
    expect(await runAssetJob(id, pending!.id, deps(racing))).toBe('skipped')
    expect(deleted).toBe(true)
    expect(await everythingUnder(id)).toEqual([])
    expect(await files(`media/${uid}/${id}/`)).toEqual([])
    // A job for a save that is already gone does nothing.
    expect(await runAssetJob(id, pending!.id, deps())).toBe('skipped')
    expect(await everythingUnder(id)).toEqual([])
  })
})

describe('saves from before M17 (legacy global media)', () => {
  /** Turn a fresh adventure into one from before M17: its pictures move to the old global places. */
  async function makeLegacy(uid: string): Promise<{ id: string; moved: AssetDoc[] }> {
    const id = await call.create(uid)
    await drainAssets(() => deps())
    const moved: AssetDoc[] = []
    for (const a of await adventureAssets(id)) {
      const file = { ...a.file!, path: storagePaths.legacyImage(a.id) }
      await bucket().file(a.file!.path).copy(bucket().file(file.path))
      await bucket().file(storagePaths.source(uid, id, a.id)).copy(bucket().file(storagePaths.legacySource(a.id)))
      const thumb = a.thumb ? { ...a.thumb, path: storagePaths.legacyThumb(a.id) } : null
      if (a.thumb) await bucket().file(a.thumb.path).copy(bucket().file(thumb!.path))
      const legacy = { ...a, file, thumb }
      await db().doc(`assets/${a.id}`).set(legacy)
      await db().doc(`adventures/${id}/assets/${a.id}`).delete()
      moved.push(legacy)
    }
    await bucket().deleteFiles({ prefix: `media/${uid}/${id}/` })
    const { mediaHome: _m, artStyleId: _a, ...old } = (await db().doc(`adventures/${id}`).get()).data()!
    await db().doc(`adventures/${id}`).set(old) // an old save has neither field
    return { id, moved }
  }

  it('keeps showing its global pictures, edits them into its own media, and deleting it never deletes them', async () => {
    const uid = 'legacy-1'
    const { id, moved } = await makeLegacy(uid)
    const base = await backgroundOf(id)
    expect(moved.map((a) => a.id)).toContain(base)
    const images = mock.calls.image.length

    // A scar on the old global background: the edit is this adventure's, its parent stays global.
    mock.queueText(...scarTurn('scorch the gate'))
    await call.turn(uid, id, 'burn the gate')
    const scar = await backgroundOf(id)
    expect(scar).not.toBe(base)
    const own = await adventureAssets(id)
    expect(own.map((a) => a.id)).toEqual([scar]) // the existing pictures were not copied or redrawn
    expect(own[0]).toMatchObject({ kind: 'room_scar', parentId: base, status: 'pending' })
    await drainAssets(() => deps())
    expect(mock.calls.image.length).toBe(images)
    expect(mock.calls.edit).toHaveLength(1)
    const done = AssetDocSchema.parse((await db().doc(`adventures/${id}/assets/${scar}`).get()).data())
    expect(done.status).toBe('ready')
    expect(done.file!.path).toBe(`media/${uid}/${id}/images/${scar}.webp`)
    // Nothing new was written to the global places.
    expect((await db().collection('assets').get()).size).toBe(moved.length)
    expect(await files('assets/')).toEqual(moved.flatMap((a) => [a.file!.path, ...(a.thumb ? [a.thumb.path] : [])]).sort())

    // Deleting the old save removes its own media but never the global pictures.
    await call.remove(uid, id)
    expect(await everythingUnder(id)).toEqual([])
    expect(await files(`media/${uid}/${id}/`)).toEqual([])
    for (const a of moved) expect((await db().doc(`assets/${a.id}`).get()).exists).toBe(true)
    expect((await files('assets/')).length).toBe(moved.flatMap((a) => [a.file, a.thumb].filter(Boolean)).length)
    expect((await files('asset-sources/')).length).toBe(moved.length)
  })

  it('a new adventure never reads the global pictures: it draws its own copy', async () => {
    const legacy = await makeLegacy('legacy-2')
    const images = mock.calls.image.length
    const fresh = await call.create('legacy-3')
    const own = await adventureAssets(fresh)
    expect(own.length).toBe(legacy.moved.length) // the same content ids …
    expect(own.every((a) => a.status === 'pending')).toBe(true) // … but its own, to be drawn
    await drainAssets(() => deps())
    expect(mock.calls.image.length).toBe(images + own.length)
  })
})

describe('npm run legacy-media (scripts/legacy-media.mjs) against the emulators', () => {
  const script = fileURLToPath(new URL('../../../scripts/legacy-media.mjs', import.meta.url))
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env }, timeout: 60_000 })
  const hex = (c: string) => c.repeat(40)

  it('dry run by default; --apply removes only the global media no adventure mentions; safe to repeat', async () => {
    // Start from no adventures at all, then one old save that uses a few global things.
    const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
    expect(res.ok).toBe(true)
    await bucket().deleteFiles({ prefix: 'assets/' })
    await bucket().deleteFiles({ prefix: 'asset-sources/' })
    const [used, parent, unused, theme, oldTheme, clip] = ['1', '2', '3', '4', '5', '6'].map(hex) as [string, string, string, string, string, string]
    await db().doc('adventures/old').set({ ownerUid: 'u', title: 'Old', thumbnailAssetId: used }) // no mediaHome: from before M17
    await db().doc('adventures/old/characters/c1').set({ themeId: theme, themeSongUrl: `https://x/o/assets%2Fthemes%2F${theme}.mp3?alt=media` })
    await db().doc(`assets/${used}`).set({ id: used, parentId: parent, status: 'ready' })
    await db().doc(`assets/${parent}`).set({ id: parent, parentId: null, status: 'ready' })
    await db().doc(`assets/${unused}`).set({ id: unused, parentId: null, status: 'ready' })
    await db().doc(`themes/${theme}`).set({ status: 'ready' })
    await db().doc(`themes/${oldTheme}`).set({ status: 'ready' })
    await db().doc(`ttsClips/${clip}`).set({ status: 'ready' })
    await db().doc('recipes/a__b').set({ result: null })
    const names = [
      ...[used, parent, unused].flatMap((id) => [`assets/${id}.webp`, `assets/${id}-thumb.webp`, `asset-sources/${id}`]),
      `assets/themes/${theme}.mp3`,
      `assets/themes/${oldTheme}.mp3`,
      `assets/tts/${clip}.mp3`,
      `assets/${hex('7')}.webp`, // a stray file nobody has a doc for
      'assets/readme.txt', // unknown shape: left alone
    ]
    for (const n of names) await bucket().file(n).save(Buffer.from('x'))

    const usage = run()
    expect(usage.status).toBe(2)
    expect(usage.stderr).toContain('--project is required')

    const dry = run('--project', EMULATOR_PROJECT_ID, '--bucket', assetBucketName())
    expect({ status: dry.status, stderr: dry.stderr }).toMatchObject({ status: 0 })
    expect(dry.stdout).toContain('dry run: nothing was deleted')
    expect(JSON.parse(dry.stdout.split('\n')[0]!)).toMatchObject({ adventures: 1, legacyAdventures: 1, assets: { total: 3, keep: 2, delete: 1 }, themes: { keep: 1, delete: 1 }, ttsClips: { delete: 0 }, recipes: { delete: 0 } })
    expect(dry.stdout).toContain(`would delete 1 global picture docs (assets/):\n  ${unused}`)
    expect(await files('assets/')).toHaveLength(names.filter((n) => n.startsWith('assets/')).length) // nothing deleted
    expect((await db().doc(`assets/${unused}`).get()).exists).toBe(true)

    const applied = run('--project', EMULATOR_PROJECT_ID, '--bucket', assetBucketName(), '--apply')
    expect({ status: applied.status, stderr: applied.stderr }).toMatchObject({ status: 0 })
    expect((await db().collection('assets').get()).docs.map((d) => d.id).sort()).toEqual([used, parent].sort())
    expect((await db().collection('themes').get()).docs.map((d) => d.id)).toEqual([theme])
    expect((await db().collection('ttsClips').get()).size).toBe(1) // an old save remains
    expect((await db().collection('recipes').get()).size).toBe(1)
    expect([...(await files('assets/')), ...(await files('asset-sources/'))].sort()).toEqual(
      [...[used, parent].flatMap((id) => [`assets/${id}.webp`, `assets/${id}-thumb.webp`, `asset-sources/${id}`]), `assets/themes/${theme}.mp3`, `assets/tts/${clip}.mp3`, 'assets/readme.txt'].sort(),
    )
    // The adventure itself is untouched.
    expect(await everythingUnder('old')).toEqual(['adventures/old', 'adventures/old/characters/c1'])

    // Again: nothing more to do.
    const again = run('--project', EMULATOR_PROJECT_ID, '--bucket', assetBucketName(), '--apply')
    expect(JSON.parse(again.stdout.split('\n')[0]!)).toMatchObject({ assets: { delete: 0 }, themes: { delete: 0 }, files: { delete: 0 } })

    // Once no save from before M17 is left, everything global goes (the unknown file stays).
    await db().recursiveDelete(db().doc('adventures/old'))
    await db().doc('adventures/new').set({ ownerUid: 'u', mediaHome: 'adventure' })
    const last = run('--project', EMULATOR_PROJECT_ID, '--bucket', assetBucketName(), '--apply')
    expect(JSON.parse(last.stdout.split('\n')[0]!)).toMatchObject({ legacyAdventures: 0, ttsClips: { delete: 1 }, recipes: { delete: 1 } })
    for (const c of ['assets', 'themes', 'ttsClips', 'recipes']) expect({ c, size: (await db().collection(c).get()).size }).toEqual({ c, size: 0 })
    expect([...(await files('assets/')), ...(await files('asset-sources/'))]).toEqual(['assets/readme.txt'])
    expect((await db().doc('adventures/new').get()).exists).toBe(true)
  })

  it('refuses a demo project without the emulators, and half-set emulator hosts', () => {
    const env = { ...process.env, FIRESTORE_EMULATOR_HOST: '', FIREBASE_STORAGE_EMULATOR_HOST: '' }
    const demo = spawnSync(process.execPath, [script, '--project', 'demo-x'], { encoding: 'utf8', env, timeout: 30_000 })
    expect(demo.status).toBe(2)
    expect(demo.stderr).toContain('demo project')
    const half = spawnSync(process.execPath, [script, '--project', 'demo-x'], { encoding: 'utf8', env: { ...env, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' }, timeout: 30_000 })
    expect(half.status).toBe(2)
    expect(half.stderr).toContain('or neither')
  })
})
