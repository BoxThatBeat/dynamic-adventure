import type { ImageRequest } from '@adventure/shared'
import { ASSET_PIPELINE_VERSION } from '../config/limits'
import { sha256 } from '../gemini/media'

/**
 * Normalise prompt text before hashing so trivial differences (case, spacing, trailing full
 * stop, Unicode forms) still hit the cache. The normalised text is also what gets generated.
 */
export function normalisePrompt(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.,;:!]+$/u, '')
}

export interface AssetKey {
  kind: ImageRequest['kind']
  prompt: string
  artStyle: string
  aspectRatio: ImageRequest['aspectRatio']
  transparent: boolean
  /** Asset being edited; null for new images. */
  parentId: string | null
}

/** Hash inputs for a request: what is drawn, never who asked or where it is used. */
export function assetKeyFor(request: ImageRequest, parentId: string | null): AssetKey {
  return {
    kind: request.kind,
    prompt: normalisePrompt(request.prompt),
    artStyle: normalisePrompt(request.artStyle),
    // Orientation is captured by the aspect ratio (backgrounds 9:16 / 16:9).
    aspectRatio: request.aspectRatio,
    transparent: request.transparent,
    parentId,
  }
}

/** Asset id = `assets/{id}` doc id and Storage file name. 40 hex chars (160 bits). */
export function assetHash(key: AssetKey, version = ASSET_PIPELINE_VERSION): string {
  const material = JSON.stringify([version, key.kind, key.prompt, key.artStyle, key.aspectRatio, key.transparent, key.parentId])
  return sha256('asset', material).slice(0, 40)
}
