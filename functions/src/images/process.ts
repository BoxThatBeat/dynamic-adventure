import type { AssetKind } from '@adventure/shared'
import sharp, { type Sharp } from 'sharp'
import { ASSET_OUTPUT } from '../config/models'
import { alphaBounds, chromaKey, type KeyColor } from './chroma'

export interface EncodedImage {
  data: Buffer
  contentType: 'image/webp'
  width: number
  height: number
}

export interface ProcessedAsset {
  main: EncodedImage
  /** Small preview for backgrounds (saves screen); null for sprites and icons. */
  thumb: EncodedImage | null
}

export class AssetProcessingError extends Error {
  override readonly name = 'AssetProcessingError'
}

/** Below this share of keyed pixels the model clearly ignored the flat key background. */
const MIN_TRANSPARENT_SHARE = 0.08
/** Below this share of key-coloured border pixels the background was not the key colour. */
const MIN_BORDER_MATCH = 0.5

async function encode(pipeline: Sharp, quality: number, alpha: boolean): Promise<EncodedImage> {
  const { data, info } = await pipeline
    .webp({ quality, ...(alpha ? { alphaQuality: 90 } : {}), effort: 4, smartSubsample: true })
    .toBuffer({ resolveWithObject: true })
  return { data, contentType: 'image/webp', width: info.width, height: info.height }
}

/** Opaque background: keep the model's (≤1K) size as WebP, plus a small thumbnail. */
export async function processBackground(input: Buffer): Promise<ProcessedAsset> {
  const { background, backgroundThumb } = ASSET_OUTPUT
  const base = sharp(input).rotate().removeAlpha()
  const main = await encode(
    base.clone().resize({ width: background.maxWidth, height: background.maxHeight, fit: 'inside', withoutEnlargement: true }),
    background.quality,
    false,
  )
  const thumb = await encode(
    base.clone().resize({ width: backgroundThumb.maxWidth, height: backgroundThumb.maxHeight, fit: 'inside', withoutEnlargement: true }),
    backgroundThumb.quality,
    false,
  )
  return { main, thumb }
}

/** Sprite or icon on a chroma background → keyed, trimmed, downscaled WebP with alpha. */
export async function processTransparent(input: Buffer, key: KeyColor, kind: 'sprite' | 'icon'): Promise<ProcessedAsset> {
  const { data, info } = await sharp(input).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const pixels = new Uint8Array(data.buffer, data.byteOffset, data.length)
  const keyed = chromaKey(pixels, info.width, info.height, key)
  if (keyed.estimate.borderMatch < MIN_BORDER_MATCH || keyed.transparentShare < MIN_TRANSPARENT_SHARE) {
    throw new AssetProcessingError(
      `the image background was not the flat ${key} key colour (border match ${keyed.estimate.borderMatch.toFixed(2)}, keyed ${keyed.transparentShare.toFixed(2)})`,
    )
  }
  const bounds = alphaBounds(keyed.data, info.width, info.height)
  if (!bounds) throw new AssetProcessingError('nothing left after removing the key colour')
  const out = ASSET_OUTPUT[kind]
  const main = await encode(
    sharp(Buffer.from(keyed.data.buffer, keyed.data.byteOffset, keyed.data.length), { raw: { width: info.width, height: info.height, channels: 4 } })
      .extract(bounds)
      .resize({ width: out.maxWidth, height: out.maxHeight, fit: 'inside', withoutEnlargement: true }),
    out.quality,
    true,
  )
  return { main, thumb: null }
}

export function outputKindOf(kind: AssetKind): 'background' | 'sprite' | 'icon' {
  if (kind === 'background' || kind === 'room_scar') return 'background'
  return kind === 'item_icon' ? 'icon' : 'sprite'
}

/** Image MIME type from magic bytes (the model may return PNG, JPEG or WebP). */
export function sniffImageType(data: Buffer): string {
  if (data[0] === 0x89 && data[1] === 0x50) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  if (data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return 'application/octet-stream'
}
