import { randomUUID } from 'node:crypto'
import { getStorage } from 'firebase-admin/storage'
import { adminApp } from '../firebase'

/**
 * Where generated images live:
 *   assets/{id}.webp          public (storage.rules), immutable, served to clients by URL
 *   assets/{id}-thumb.webp    public, small background preview
 *   asset-sources/{id}        private: the model's raw output, input for later edits
 *                             (scars, sprite variants) so edits never start from a keyed or
 *                             recompressed copy.
 */
export interface AssetFileStore {
  /** Upload and return a public download URL. */
  savePublic(path: string, data: Buffer, contentType: string): Promise<string>
  savePrivate(path: string, data: Buffer, contentType: string): Promise<void>
  load(path: string): Promise<Buffer>
}

export const assetPaths = {
  main: (id: string) => `assets/${id}.webp`,
  thumb: (id: string) => `assets/${id}-thumb.webp`,
  source: (id: string) => `asset-sources/${id}`,
}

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
  }
}
