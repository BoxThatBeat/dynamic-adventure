import { randomUUID } from 'node:crypto'
import { AssetDocSchema, type AssetDoc, type AssetFile } from '@adventure/shared'
import { MAX_IMAGE_SIZE, type ImageSizeTier } from '../config/models'
import { db } from '../firebase'
import { legacyRefs, liveAdventureOwner, readsLegacyMedia, refs } from '../game/store'
import { geminiForOwner, keyProblemOf } from '../gemini/resolve'
import { providerFrom, type GeminiSource } from '../gemini/source'
import type { AspectRatio } from '../gemini/types'
import { chooseKeyColor, type KeyColor } from './chroma'
import { outputKindOf, processBackground, processTransparent, sniffImageType, type EncodedImage } from './process'
import { backgroundPrompt, iconPrompt, scarEditPrompt, spritePrompt, variantEditPrompt } from './prompts'
import { assetPaths, firebaseAssetStore, type AssetFileStore, type AssetLocation } from './storage'

/** What to ask the image model for one asset (pure; unit-tested for the size cap). */
export interface GenerationSpec {
  mode: 'generate' | 'edit'
  prompt: string
  aspectRatio: AspectRatio
  imageSize: ImageSizeTier
  keyColor: KeyColor | null
  /** Private source image of the parent (edits only). */
  sourcePath: string | null
}

/**
 * The parent of an edit and where its raw source image is stored (the adventure's `sources/`, or
 * `asset-sources/` for a parent from the global cache of an old save).
 */
export interface EditParent {
  doc: AssetDoc
  sourcePath: string
}

export function generationSpec(doc: AssetDoc, parent: EditParent | null): GenerationSpec {
  const base = { aspectRatio: doc.aspectRatio, imageSize: MAX_IMAGE_SIZE }
  if (doc.parentId) {
    if (!parent) throw new Error(`asset ${doc.id} edits ${doc.parentId}, which is missing`)
    const keyColor = doc.transparent ? (parent.doc.keyColor ?? chooseKeyColor(parent.doc.prompt)) : null
    return {
      ...base,
      mode: 'edit',
      prompt: keyColor ? variantEditPrompt(doc, keyColor) : scarEditPrompt(doc),
      keyColor,
      sourcePath: parent.sourcePath,
    }
  }
  if (!doc.transparent) return { ...base, mode: 'generate', prompt: backgroundPrompt(doc), keyColor: null, sourcePath: null }
  const keyColor = chooseKeyColor(`${doc.prompt} ${doc.artStyle}`)
  return {
    ...base,
    mode: 'generate',
    prompt: doc.kind === 'item_icon' ? iconPrompt(doc, keyColor) : spritePrompt(doc, keyColor),
    keyColor,
    sourcePath: null,
  }
}

export interface AssetJobDeps {
  /** M18: production resolves the adventure owner's payer (`geminiForOwner`); tests pass a provider. */
  gemini: GeminiSource
  store: AssetFileStore
  now: () => number
}

export function defaultJobDeps(): AssetJobDeps {
  return { gemini: geminiForOwner, store: firebaseAssetStore(), now: Date.now }
}

export type AssetJobResult = 'ready' | 'failed' | 'waiting' | 'skipped'

function parseAsset(data: unknown): AssetDoc | null {
  const parsed = AssetDocSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

const fileOf = (path: string, url: string, img: EncodedImage): AssetFile => ({ path, url, width: img.width, height: img.height })

/**
 * Generate (or edit) one `pending` asset of an adventure (M17: `adventures/{adventureId}/assets/{assetId}`).
 * Safe to run any number of times concurrently for the same id — duplicate trigger deliveries
 * included — because a transaction claims the doc (`pending` → `generating` with a token) and
 * only the claim holder may complete or fail it.
 *
 *   1. claim: not pending → skipped; the adventure is gone or being deleted → skipped (nothing is
 *      drawn for a deleted save). An edit whose parent is not ready → `waiting` (the parent's
 *      completion re-queues it). Otherwise → generating, attempts + 1. The files go under the
 *      adventure owner's prefix (`media/{ownerUid}/{adventureId}/`): the owner is who it is for
 *      (and, with M18, whose key pays).
 *   2. call the model (edits get the parent's private source image), key/trim/resize, upload.
 *   3. complete: ready + file/thumb URLs; then re-queue children waiting on this asset. If the
 *      adventure was deleted meanwhile, the uploaded files are removed again and nothing is written.
 *   On error: failed + message (retry via the retryAsset callable or a later request).
 */
export async function runAssetJob(adventureId: string, assetId: string, deps: AssetJobDeps = defaultJobDeps()): Promise<AssetJobResult> {
  const ref = refs.asset(adventureId, assetId)
  const token = randomUUID()

  const claimed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const doc = snap.exists ? parseAsset(snap.data()) : null
    if (!doc || doc.status !== 'pending') return null
    const owner = await liveAdventureOwner(adventureId, tx)
    if (!owner) return null
    const at: AssetLocation = { uid: owner.uid, adventureId }
    let parent: EditParent | null = null
    if (doc.parentId) {
      // The adventure's own copy first; an old save's edit chain may start in the global cache.
      const own = await tx.get(refs.asset(adventureId, doc.parentId))
      const ownDoc = own.exists ? parseAsset(own.data()) : null
      if (ownDoc) parent = { doc: ownDoc, sourcePath: assetPaths.source(at, ownDoc.id) }
      else if (readsLegacyMedia(owner)) {
        const old = await tx.get(legacyRefs.asset(doc.parentId))
        const oldDoc = old.exists ? parseAsset(old.data()) : null
        if (oldDoc) parent = { doc: oldDoc, sourcePath: assetPaths.legacySource(oldDoc.id) }
      }
      const now = deps.now()
      if (!parent) {
        tx.update(ref, { status: 'failed', error: `parent asset ${doc.parentId} is missing`, updatedAtMs: now })
        return 'failed' as const
      }
      if (parent.doc.status !== 'ready') {
        // (A global parent that is not ready never becomes ready: retryAsset adopts it, M17.)
        tx.update(ref, { status: 'waiting', updatedAtMs: now })
        return 'waiting' as const
      }
    }
    const now = deps.now()
    tx.update(ref, { status: 'generating', claim: { token, atMs: now }, attempts: doc.attempts + 1, error: null, updatedAtMs: now })
    return { doc, parent, at }
  })
  if (claimed === null) return 'skipped'
  if (claimed === 'failed' || claimed === 'waiting') return claimed
  const { doc, parent, at } = claimed
  const paths = { source: assetPaths.source(at, assetId), main: assetPaths.main(at, assetId), thumb: assetPaths.thumb(at, assetId) }

  try {
    const spec = generationSpec(doc, parent)
    const tag = `asset:${doc.kind}:${assetId.slice(0, 8)}`
    // M18: whose key pays is decided here, by the adventure's owner, right before the call.
    const gemini = await providerFrom(deps.gemini, at.uid)
    const response =
      spec.mode === 'edit'
        ? await gemini.editImage({
            prompt: spec.prompt,
            image: await loadSource(deps.store, spec.sourcePath!),
            aspectRatio: spec.aspectRatio,
            imageSize: spec.imageSize,
            tag,
          })
        : await gemini.generateImage({ prompt: spec.prompt, aspectRatio: spec.aspectRatio, imageSize: spec.imageSize, tag })

    const source = response.image.data
    const outKind = outputKindOf(doc.kind)
    const processed = outKind === 'background' ? await processBackground(source) : await processTransparent(source, spec.keyColor ?? 'magenta', outKind)

    await deps.store.savePrivate(paths.source, source, sniffImageType(source))
    const mainUrl = await deps.store.savePublic(paths.main, processed.main.data, processed.main.contentType)
    const thumbUrl = processed.thumb ? await deps.store.savePublic(paths.thumb, processed.thumb.data, processed.thumb.contentType) : null

    const completed = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const current = snap.exists ? parseAsset(snap.data()) : null
      const owner = await liveAdventureOwner(adventureId, tx)
      if (!owner) return 'deleted' as const
      if (!current || current.status !== 'generating' || current.claim?.token !== token) return 'lost' as const
      tx.update(ref, {
        status: 'ready',
        file: fileOf(paths.main, mainUrl, processed.main),
        thumb: processed.thumb && thumbUrl ? fileOf(paths.thumb, thumbUrl, processed.thumb) : null,
        keyColor: spec.keyColor,
        claim: null,
        error: null,
        updatedAtMs: deps.now(),
      } satisfies Partial<AssetDoc>)
      return 'ready' as const
    })
    if (completed === 'deleted') {
      // The save was deleted while this was drawn: leave nothing behind.
      await Promise.all(Object.values(paths).map((p) => deps.store.remove(p).catch(() => undefined)))
      return 'skipped'
    }
    if (completed === 'lost') return 'skipped'
    await requeueWaitingChildren(adventureId, assetId, deps.now)
    return 'ready'
  } catch (err) {
    // Errors from the providers are already scrubbed of keys (gemini/resolve.ts BoundGemini).
    const keyProblem = keyProblemOf(err)?.problem ?? null
    const message = (keyProblem ? `the player’s own Gemini key: ${keyProblem}` : err instanceof Error ? err.message : String(err)).slice(0, 500)
    console.warn('asset generation failed', adventureId, assetId, doc.kind, message)
    await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const current = snap.exists ? parseAsset(snap.data()) : null
      if (current?.status === 'generating' && current.claim?.token === token) {
        tx.update(ref, { status: 'failed', error: message, problem: keyProblem, claim: null, updatedAtMs: deps.now() })
      }
    })
    return 'failed'
  }
}

async function loadSource(store: AssetFileStore, path: string) {
  const data = await store.load(path)
  return { mimeType: sniffImageType(data), data }
}

/** Put the adventure's edits that were waiting on `parentId` back to pending (each in its own small transaction). */
export async function requeueWaitingChildren(adventureId: string, parentId: string, now: () => number = Date.now): Promise<string[]> {
  const children = await refs.assets(adventureId).where('parentId', '==', parentId).get()
  const requeued: string[] = []
  for (const child of children.docs) {
    if (child.get('status') !== 'waiting') continue
    const done = await db().runTransaction(async (tx) => {
      const snap = await tx.get(child.ref)
      if (snap.get('status') !== 'waiting') return false
      tx.update(child.ref, { status: 'pending', updatedAtMs: now() })
      return true
    })
    if (done) requeued.push(child.id)
  }
  return requeued
}
