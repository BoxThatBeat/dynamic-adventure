import type { AssetDoc, AssetKind } from '@adventure/shared'

/** Asset doc for client tests. */
export function assetDoc(id: string, over: Partial<AssetDoc> = {}, kind: AssetKind = 'background'): AssetDoc {
  const ready = (over.status ?? 'ready') === 'ready'
  const background = kind === 'background' || kind === 'room_scar'
  const [width, height] = background ? (over.orientation === 'landscape' ? [1376, 768] : [768, 1376]) : [300, 600]
  return {
    id,
    kind,
    status: 'ready',
    prompt: 'p',
    artStyle: 's',
    aspectRatio: background ? '9:16' : '3:4',
    orientation: background ? 'portrait' : null,
    transparent: !background,
    keyColor: background ? null : 'magenta',
    parentId: null,
    file: ready ? { path: `assets/${id}.webp`, url: `https://img.test/${id}.webp`, width, height } : null,
    thumb: ready && background ? { path: `assets/${id}-thumb.webp`, url: `https://img.test/${id}-thumb.webp`, width: 202, height: 360 } : null,
    attempts: ready ? 1 : 0,
    error: null,
    claim: null,
    version: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...over,
  }
}
