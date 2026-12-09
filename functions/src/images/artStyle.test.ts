import { createHash } from 'node:crypto'
import { ART_STYLES, ArtStyleIdSchema, CreateAdventureRequestSchema, adventureArtStyle, artStyleById, type ImageRequest } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { sampleAssetDoc } from '../../test/assetFixtures'
import { PRESET_STYLES } from '../game/prompts'
import { assetHash, assetKeyFor } from './hash'
import { generationSpec } from './job'
import { backgroundPrompt, chosenStyleLine, iconPrompt, scarEditPrompt, spritePrompt, subjectAlone, variantEditPrompt } from './prompts'

/**
 * M17 part B: the art style dropdown. "Default" sends no style, so every picture prompt (and every
 * picture id) of a default-style adventure is byte-for-byte what it was before M17.
 *
 * GOLDEN was computed from the pre-M17 code (commit 18158b7, functions/src/images/prompts.ts and
 * hash.ts at that commit) with exactly the inputs below. If this test fails, a "Default" adventure
 * no longer gets the pictures it used to: fix the prompt code, do not update the constant.
 *
 * M20 changed the wording on purpose for every style (the owner asked for it: sprites and icons
 * alone, without ground or shadow; portrait ground near the bottom). The test takes exactly those
 * M20 sentences back out before hashing, so it still proves that nothing else changed.
 */
const M20_PORTRAIT_GROUND = 'standing on open ground near the bottom of the picture (about 85% of the way down): keep the lower half open, simple floor or ground. '
const PRE_M20_PORTRAIT_GROUND =
  'standing on open ground about 40–50% of the way down: keep that band clear, and keep the lower half simple floor or ground (the game text panel covers it). '
const withoutM20 = (prompt: string) =>
  prompt.split(subjectAlone('character')).join('').split(subjectAlone('object')).join('').replace(M20_PORTRAIT_GROUND, PRE_M20_PORTRAIT_GROUND)

const GOLDEN = '07a204b00275b93537fbcba6182c8629cc650993a628a6ba581b21bba3f98043'

const req = (artStyle: string, over: Partial<ImageRequest> = {}): ImageRequest => ({
  kind: 'background',
  target: { owner: 'room', ownerId: 'r', slot: 'background', key: null, orientation: 'portrait' },
  prompt: 'a misty village gate at dusk',
  artStyle,
  parent: null,
  transparent: false,
  aspectRatio: '9:16',
  ...over,
})

describe('art styles (M17)', () => {
  it('"Default" (no style sent) keeps every prompt and picture id byte-for-byte as before M17', () => {
    const parts: string[] = []
    for (const preset of ['fantasy', 'scifi', 'noir', 'horror'] as const) {
      // What createAdventure stores when the request has no artStyle.
      const advStyle = adventureArtStyle(PRESET_STYLES[preset].artStyle, CreateAdventureRequestSchema.parse({ preset, orientation: 'portrait' }).artStyle)
      expect(advStyle).toBe(PRESET_STYLES[preset].artStyle)
      const artStyle = assetKeyFor(req(advStyle), null).artStyle // as stored on the asset doc (normalised)
      for (const orientation of ['portrait', 'landscape'] as const) parts.push(backgroundPrompt({ prompt: 'a misty village gate at dusk', artStyle, orientation }))
      for (const key of ['magenta', 'green'] as const) {
        parts.push(spritePrompt({ prompt: 'a tired old guard in dented mail', artStyle }, key))
        parts.push(iconPrompt({ prompt: 'a brass lantern', artStyle }, key))
        parts.push(variantEditPrompt({ prompt: 'add a bandage on the arm', artStyle }, key))
      }
      parts.push(scarEditPrompt({ prompt: 'scorch the door', orientation: 'portrait', aspectRatio: '9:16', artStyle }))
      parts.push(assetHash(assetKeyFor(req(advStyle), null)))
    }
    expect(parts).toHaveLength(40)
    expect(parts.filter((p) => p !== withoutM20(p))).toHaveLength(4 * (1 + 6)) // the portrait background, and every sprite, icon and sprite edit
    expect(createHash('sha256').update(parts.map(withoutM20).join('\n---\n')).digest('hex')).toBe(GOLDEN)
  })

  it('the list: 8–12 styles, unique ids, technique-and-look prompts, and unknown ids are refused', () => {
    expect(ART_STYLES.length).toBeGreaterThanOrEqual(8)
    expect(ART_STYLES.length).toBeLessThanOrEqual(12)
    expect(new Set(ART_STYLES.map((s) => s.id)).size).toBe(ART_STYLES.length)
    for (const s of ART_STYLES) {
      expect(s.prompt.length).toBeLessThanOrEqual(300) // Adventure.artStyle max
      // No artists, studios or brands: no "in the style of", no proper names other than the first word.
      expect(s.prompt).not.toMatch(/\bstyle of\b|\bby\b|studio|™|®/i)
    }
    expect(ArtStyleIdSchema.safeParse('pixel-art').success).toBe(true)
    expect(CreateAdventureRequestSchema.safeParse({ preset: 'fantasy', orientation: 'portrait', artStyle: 'made-up' }).success).toBe(false)
    expect(CreateAdventureRequestSchema.safeParse({ preset: 'fantasy', orientation: 'portrait', artStyle: 'default' }).success).toBe(false)
    expect(artStyleById('nope')).toBeNull()
  })

  it('a chosen style replaces the preset line in every generated picture and is named in every edit', () => {
    const pixel = artStyleById('pixel-art')!
    const advStyle = adventureArtStyle(PRESET_STYLES.noir.artStyle, 'pixel-art')
    expect(advStyle).toBe(pixel.prompt)
    const artStyle = assetKeyFor(req(advStyle), null).artStyle
    const bg = generationSpec(sampleAssetDoc('background', { artStyle }), null)
    expect(bg.prompt.startsWith(`${artStyle}. `)).toBe(true)
    expect(bg.prompt).not.toMatch(/noir/i)
    const sprite = generationSpec(sampleAssetDoc('sprite', { artStyle }), null)
    expect(sprite.prompt.startsWith(`${artStyle}. `)).toBe(true)
    const icon = generationSpec(sampleAssetDoc('item_icon', { artStyle }), null)
    expect(icon.prompt.startsWith(`${artStyle}. `)).toBe(true)
    const parentBg = { doc: sampleAssetDoc('background', { id: 'p0000000000000000000', status: 'ready', artStyle }), sourcePath: 'media/u/a/sources/p' }
    const scar = generationSpec(sampleAssetDoc('room_scar', { artStyle }), parentBg)
    expect(scar.prompt).toContain(`The art style is: ${pixel.prompt}.`)
    const parentSprite = { doc: sampleAssetDoc('sprite', { id: 'p0000000000000000000', status: 'ready', artStyle, keyColor: 'magenta' }), sourcePath: 'media/u/a/sources/p' }
    const look = generationSpec(sampleAssetDoc('sprite_variant', { artStyle }), parentSprite)
    expect(look.prompt).toContain(`The art style is: ${pixel.prompt}.`)
    // A different style is a different picture (the style is part of the id).
    expect(assetHash(assetKeyFor(req(advStyle), null))).not.toBe(assetHash(assetKeyFor(req(PRESET_STYLES.noir.artStyle), null)))
    // The preset's own line never adds an edit style sentence.
    expect(chosenStyleLine(PRESET_STYLES.noir.artStyle)).toBe('')
  })
})
