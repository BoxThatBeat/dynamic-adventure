import { AssetDocSchema, type AssetDoc, type AssetKind } from '@adventure/shared'

export const ASSET_KINDS_FOR_TEST: AssetKind[] = ['background', 'room_scar', 'sprite', 'sprite_variant', 'item_icon']

/** A valid asset doc of each kind (edits get a parent id). */
export function sampleAssetDoc(kind: AssetKind, over: Partial<AssetDoc> = {}): AssetDoc {
  const background = kind === 'background' || kind === 'room_scar'
  return AssetDocSchema.parse({
    id: `${kind.replace(/_/g, '')}0000000000000000`.slice(0, 20),
    kind,
    status: 'pending',
    prompt: background ? 'a misty village gate' : kind === 'item_icon' ? 'a coil of rope' : 'an old lamplighter',
    artStyle: 'painterly storybook',
    aspectRatio: background ? '16:9' : kind === 'item_icon' ? '1:1' : '3:4',
    orientation: background ? 'landscape' : null,
    transparent: !background,
    keyColor: null,
    parentId: kind === 'room_scar' || kind === 'sprite_variant' ? 'parent00000000000000' : null,
    file: null,
    thumb: null,
    attempts: 0,
    error: null,
    claim: null,
    version: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...over,
  } satisfies AssetDoc)
}
