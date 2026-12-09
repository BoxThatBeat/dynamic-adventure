import { randomUUID } from 'node:crypto'
import { storagePaths } from '@adventure/shared'
import { getStorage } from 'firebase-admin/storage'
import { adminApp } from '../firebase'

/**
 * Where generated files live (M17; shared/src/firestore.ts `storagePaths`), all under the
 * adventure's own prefix `media/{ownerUid}/{adventureId}/`:
 *   images/{id}.webp        owner-readable (storage.rules), immutable, served to the owner by URL
 *   images/{id}-thumb.webp  small background preview
 *   sources/{id}            server-only: the model's raw output, input for later edits (scars,
 *                           sprite variants) so edits never start from a keyed or recompressed copy
 * Before M17: `assets/{id}.webp`, `assets/{id}-thumb.webp` (public) and `asset-sources/{id}`
 * (private), still read for old saves' edit chains, never written.
 */
export interface AssetFileStore {
  /** Upload and return a download URL (a capability URL with its own token). */
  savePublic(path: string, data: Buffer, contentType: string): Promise<string>
  savePrivate(path: string, data: Buffer, contentType: string): Promise<void>
  load(path: string): Promise<Buffer>
  /** Delete one file; a missing file is not an error. */
  remove(path: string): Promise<void>
  /** Delete every file under a prefix, page by page; returns how many were deleted. Safe to repeat. */
  removePrefix(prefix: string): Promise<number>
}

/** Storage paths of one adventure's picture (the owner's uid is part of the path, M17). */
export interface AssetLocation {
  uid: string
  adventureId: string
}

export const assetPaths = {
  main: (at: AssetLocation, id: string) => storagePaths.image(at.uid, at.adventureId, id),
  thumb: (at: AssetLocation, id: string) => storagePaths.thumb(at.uid, at.adventureId, id),
  source: (at: AssetLocation, id: string) => storagePaths.source(at.uid, at.adventureId, id),
  /** A pre-M17 parent's raw output (read-only). */
  legacySource: (id: string) => storagePaths.legacySource(id),
}

/** Files listed per page when deleting a prefix. */
export const DELETE_PAGE_SIZE = 200

/** Asset files never change once written (the id is a content hash). */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** Bucket: ASSET_BUCKET, else the project's default bucket from FIREBASE_CONFIG, else `<project>.appspot.com`. */
export function assetBucketName(env: NodeJS.ProcessEnv = process.env): string {
  if (env.ASSET_BUCKET) return env.ASSET_BUCKET
  try {
    const config = JSON.parse(env.FIREBASE_CONFIG ?? '{}') as { storageBucket?: string; projectId?: string }
    if (config.storageBucket) return config.storageBucket
    if (config.projectId) return `${config.projectId}.appspot.com`
  } catch {
    // fall through
  }
  const project = env.GCLOUD_PROJECT ?? env.GOOGLE_CLOUD_PROJECT
  if (!project) throw new Error('Cannot determine the Storage bucket: set ASSET_BUCKET or FIREBASE_CONFIG')
  return `${project}.appspot.com`
}

/** Download URL in the Firebase Storage format (emulator-aware), using our own token. */
export function downloadUrl(bucket: string, path: string, token: string, env: NodeJS.ProcessEnv = process.env): string {
  const emulator = env.FIREBASE_STORAGE_EMULATOR_HOST ?? env.STORAGE_EMULATOR_HOST
  const origin = emulator ? (emulator.startsWith('http') ? emulator : `http://${emulator}`) : 'https://firebasestorage.googleapis.com'
  return `${origin}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${token}`
}

export function firebaseAssetStore(): AssetFileStore {
  const name = assetBucketName()
  const bucket = getStorage(adminApp()).bucket(name)
  return {
    async savePublic(path, data, contentType) {
      const token = randomUUID()
      await bucket.file(path).save(data, {
        resumable: false,
        contentType,
        metadata: { cacheControl: IMMUTABLE_CACHE_CONTROL, metadata: { firebaseStorageDownloadTokens: token } },
      })
      return downloadUrl(name, path, token)
    },
    async savePrivate(path, data, contentType) {
      await bucket.file(path).save(data, { resumable: false, contentType, metadata: { cacheControl: 'private, max-age=0' } })
    },
    async load(path) {
      const [data] = await bucket.file(path).download()
      return data
    },
    async remove(path) {
      await bucket.file(path).delete({ ignoreNotFound: true })
    },
    async removePrefix(prefix) {
      if (!prefix.endsWith('/') || prefix.split('/').filter(Boolean).length < 3) throw new Error(`refusing to delete the broad prefix "${prefix}"`)
      // Always list the first page again after deleting one: files added meanwhile are caught too.
      let deleted = 0
      for (let page = 0; page < 100_000; page++) {
        const [files] = await bucket.getFiles({ prefix, maxResults: DELETE_PAGE_SIZE, autoPaginate: false })
        if (!files.length) return deleted
        await Promise.all(files.map((f) => f.delete({ ignoreNotFound: true })))
        deleted += files.length
      }
      throw new Error(`gave up deleting ${prefix}: too many files`)
    },
  }
}

/** In-memory store for unit tests. */
export function memoryAssetStore(): AssetFileStore & { files: Map<string, { data: Buffer; contentType: string; public: boolean }> } {
  const files = new Map<string, { data: Buffer; contentType: string; public: boolean }>()
  return {
    files,
    async savePublic(path, data, contentType) {
      files.set(path, { data, contentType, public: true })
      return `memory://${path}`
    },
    async savePrivate(path, data, contentType) {
      files.set(path, { data, contentType, public: false })
    },
    async load(path) {
      const f = files.get(path)
      if (!f) throw new Error(`no such file: ${path}`)
      return f.data
    },
    async remove(path) {
      files.delete(path)
    },
    async removePrefix(prefix) {
      let n = 0
      for (const path of [...files.keys()]) if (path.startsWith(prefix) && files.delete(path)) n++
      return n
    },
  }
}
