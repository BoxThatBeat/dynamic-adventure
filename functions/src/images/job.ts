import { randomUUID } from 'node:crypto'
import { AssetDocSchema, type AssetDoc, type AssetFile } from '@adventure/shared'
import { MAX_IMAGE_SIZE, type ImageSizeTier } from '../config/models'
import { db } from '../firebase'
import { refs } from '../game/store'
import { getGemini, type AspectRatio, type GeminiProvider } from '../gemini'
import { chooseKeyColor, type KeyColor } from './chroma'
import { outputKindOf, processBackground, processTransparent, sniffImageType, type EncodedImage } from './process'
import { backgroundPrompt, iconPrompt, scarEditPrompt, spritePrompt, variantEditPrompt } from './prompts'
import { assetPaths, firebaseAssetStore, type AssetFileStore } from './storage'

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

export function generationSpec(doc: AssetDoc, parent: AssetDoc | null): GenerationSpec {
  const base = { aspectRatio: doc.aspectRatio, imageSize: MAX_IMAGE_SIZE }
  if (doc.parentId) {
    if (!parent) throw new Error(`asset ${doc.id} edits ${doc.parentId}, which is missing`)
    const keyColor = doc.transparent ? (parent.keyColor ?? chooseKeyColor(parent.prompt)) : null
    return {
      ...base,
      mode: 'edit',
      prompt: keyColor ? variantEditPrompt(doc, keyColor) : scarEditPrompt(doc),
      keyColor,
      sourcePath: assetPaths.source(parent.id),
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
  gemini: GeminiProvider
  store: AssetFileStore
  now: () => number
}

export function defaultJobDeps(): AssetJobDeps {
  return { gemini: getGemini(), store: firebaseAssetStore(), now: Date.now }
}

export type AssetJobResult = 'ready' | 'failed' | 'waiting' | 'skipped'

function parseAsset(data: unknown): AssetDoc | null {
  const parsed = AssetDocSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

const fileOf = (path: string, url: string, img: EncodedImage): AssetFile => ({ path, url, width: img.width, height: img.height })

/**
 * Generate (or edit) one `pending` asset. Safe to run any number of times concurrently for the
 * same id — duplicate trigger deliveries included — because a transaction claims the doc
 * (`pending` → `generating` with a token) and only the claim holder may complete or fail it.
 *
 *   1. claim: not pending → skipped. An edit whose parent is not ready → `waiting` (the parent's
 *      completion re-queues it). Otherwise → generating, attempts + 1.
 *   2. call the model (edits get the parent's private source image), key/trim/resize, upload.
 *   3. complete: ready + file/thumb URLs; then re-queue children waiting on this asset.
 *   On error: failed + message (retry via the retryAsset callable or a later request).
 */
export async function runAssetJob(assetId: string, deps: AssetJobDeps = defaultJobDeps()): Promise<AssetJobResult> {
  const ref = refs.asset(assetId)
  const token = randomUUID()

  const claimed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const doc = snap.exists ? parseAsset(snap.data()) : null
    if (!doc || doc.status !== 'pending') return null
    let parent: AssetDoc | null = null
    if (doc.parentId) {
      const parentSnap = await tx.get(refs.asset(doc.parentId))
      parent = parentSnap.exists ? parseAsset(parentSnap.data()) : null
      const now = deps.now()
      if (!parent) {
        tx.update(ref, { status: 'failed', error: `parent asset ${doc.parentId} is missing`, updatedAtMs: now })
        return 'failed' as const
      }
      if (parent.status !== 'ready') {
        tx.update(ref, { status: 'waiting', updatedAtMs: now })
        return 'waiting' as const
      }
    }
    const now = deps.now()
    tx.update(ref, { status: 'generating', claim: { token, atMs: now }, attempts: doc.attempts + 1, error: null, updatedAtMs: now })
    return { doc, parent }
  })
  if (claimed === null) return 'skipped'
  if (claimed === 'failed' || claimed === 'waiting') return claimed
  const { doc, parent } = claimed

  try {
    const spec = generationSpec(doc, parent)
    const tag = `asset:${doc.kind}:${assetId.slice(0, 8)}`
    const response =
      spec.mode === 'edit'
        ? await deps.gemini.editImage({
            prompt: spec.prompt,
            image: await loadSource(deps.store, spec.sourcePath!),
            aspectRatio: spec.aspectRatio,
            imageSize: spec.imageSize,
            tag,
          })
        : await deps.gemini.generateImage({ prompt: spec.prompt, aspectRatio: spec.aspectRatio, imageSize: spec.imageSize, tag })

    const source = response.image.data
    const outKind = outputKindOf(doc.kind)
    const processed = outKind === 'background' ? await processBackground(source) : await processTransparent(source, spec.keyColor ?? 'magenta', outKind)

    await deps.store.savePrivate(assetPaths.source(assetId), source, sniffImageType(source))
    const mainUrl = await deps.store.savePublic(assetPaths.main(assetId), processed.main.data, processed.main.contentType)
    const thumbUrl = processed.thumb ? await deps.store.savePublic(assetPaths.thumb(assetId), processed.thumb.data, processed.thumb.contentType) : null

    const completed = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const current = snap.exists ? parseAsset(snap.data()) : null
      if (!current || current.status !== 'generating' || current.claim?.token !== token) return false
      tx.update(ref, {
        status: 'ready',
        file: fileOf(assetPaths.main(assetId), mainUrl, processed.main),
        thumb: processed.thumb && thumbUrl ? fileOf(assetPaths.thumb(assetId), thumbUrl, processed.thumb) : null,
        keyColor: spec.keyColor,
        claim: null,
        error: null,
        updatedAtMs: deps.now(),
      } satisfies Partial<AssetDoc>)
      return true
    })
    if (!completed) return 'skipped'
    await requeueWaitingChildren(assetId, deps.now)
    return 'ready'
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    console.warn('asset generation failed', assetId, doc.kind, message)
    await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const current = snap.exists ? parseAsset(snap.data()) : null
      if (current?.status === 'generating' && current.claim?.token === token) {
        tx.update(ref, { status: 'failed', error: message, claim: null, updatedAtMs: deps.now() })
      }
    })
    return 'failed'
  }
}

async function loadSource(store: AssetFileStore, path: string) {
  const data = await store.load(path)
  return { mimeType: sniffImageType(data), data }
}

/** Put edits that were waiting on `parentId` back to pending (each in its own small transaction). */
export async function requeueWaitingChildren(parentId: string, now: () => number = Date.now): Promise<string[]> {
  const children = await refs.assets().where('parentId', '==', parentId).get()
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
