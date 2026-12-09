import { describe, expect, it } from 'vitest'
import { sampleAssetDoc } from '../../test/assetFixtures'
import { generationSpec } from './job'
import { assetPaths } from './storage'

const AT = { uid: 'u1', adventureId: 'adv-1' }

describe('generationSpec (what the model is asked for)', () => {
  it('backgrounds: generated in the asset orientation, no key colour, no characters', () => {
    const spec = generationSpec(sampleAssetDoc('background', { orientation: 'portrait', aspectRatio: '9:16' }), null)
    expect(spec).toMatchObject({ mode: 'generate', aspectRatio: '9:16', keyColor: null, sourcePath: null })
    expect(spec.prompt).toMatch(/9:16 portrait/)
    expect(spec.prompt).toMatch(/a misty village gate/)
    expect(spec.prompt).toMatch(/Do not draw any people/)
  })

  it('sprites and icons: flat chroma background in a colour chosen away from the subject', () => {
    const sprite = generationSpec(sampleAssetDoc('sprite'), null)
    expect(sprite).toMatchObject({ mode: 'generate', aspectRatio: '3:4', keyColor: 'magenta' })
    expect(sprite.prompt).toMatch(/#FF00FF/)
    expect(sprite.prompt).toMatch(/head to the feet/)
    const witch = generationSpec(sampleAssetDoc('sprite', { prompt: 'a witch in a purple robe' }), null)
    expect(witch.keyColor).toBe('green')
    expect(witch.prompt).toMatch(/#00FF00/)
    const icon = generationSpec(sampleAssetDoc('item_icon'), null)
    expect(icon).toMatchObject({ aspectRatio: '1:1', keyColor: 'magenta' })
    expect(icon.prompt).toMatch(/inventory item icon/)
  })

  it('scars edit the parent background source and keep everything else', () => {
    const parent = sampleAssetDoc('background', { id: 'parent00000000000000', status: 'ready' })
    const spec = generationSpec(sampleAssetDoc('room_scar', { prompt: 'scorch the door' }), { doc: parent, sourcePath: assetPaths.source(AT, parent.id) })
    expect(spec).toMatchObject({ mode: 'edit', keyColor: null, sourcePath: `media/u1/adv-1/sources/${parent.id}` })
    expect(spec.prompt).toMatch(/scorch the door/)
    expect(spec.prompt).toMatch(/Keep the same scene/)
  })

  it('sprite variants edit the parent sprite and keep its key colour', () => {
    const parent = sampleAssetDoc('sprite', { id: 'parent00000000000000', status: 'ready', keyColor: 'green' })
    const spec = generationSpec(sampleAssetDoc('sprite_variant', { prompt: 'add a bandage' }), { doc: parent, sourcePath: assetPaths.legacySource(parent.id) })
    expect(spec).toMatchObject({ mode: 'edit', keyColor: 'green', sourcePath: `asset-sources/${parent.id}` }) // an old save's global parent
    expect(spec.prompt).toMatch(/#00FF00/)
  })

  it('an edit without its parent is an error', () => {
    expect(() => generationSpec(sampleAssetDoc('room_scar'), null)).toThrow(/missing/)
  })
})
