import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { ASSET_OUTPUT } from '../config/models'
import { MockGemini } from '../gemini'
import { solidPng } from '../gemini/media'
import { processBackground, processTransparent, sniffImageType } from './process'
import { backgroundPrompt, spritePrompt } from './prompts'

describe('image processing', () => {
  it('backgrounds keep the 1K size as WebP and get a small thumbnail', async () => {
    const mock = new MockGemini()
    const { image } = await mock.generateImage({ prompt: backgroundPrompt({ prompt: 'gate', artStyle: 'ink', orientation: 'portrait' }), aspectRatio: '9:16' })
    const out = await processBackground(image.data)
    expect([out.main.width, out.main.height]).toEqual([768, 1376])
    expect(out.main.contentType).toBe('image/webp')
    expect(sniffImageType(out.main.data)).toBe('image/webp')
    expect(Math.max(out.thumb!.width, out.thumb!.height)).toBe(ASSET_OUTPUT.backgroundThumb.maxHeight)
    expect(out.main.data.length).toBeLessThan(image.data.length)
  })

  it('mock sprites are keyed to real alpha, trimmed to the figure and downscaled', async () => {
    const mock = new MockGemini()
    const { image } = await mock.generateImage({ prompt: spritePrompt({ prompt: 'old lamplighter', artStyle: 'ink' }, 'magenta'), aspectRatio: '3:4' })
    const out = await processTransparent(image.data, 'magenta', 'sprite')
    expect(out.thumb).toBeNull()
    expect(out.main.height).toBe(ASSET_OUTPUT.sprite.maxHeight)
    expect(out.main.width).toBeLessThan(out.main.height * 0.75) // trimmed: narrower than the 3:4 canvas
    const { data, info } = await sharp(out.main.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(info.channels).toBe(4)
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]!
    expect(alphaAt(0, 0)).toBe(0) // corner is background
    expect(alphaAt(Math.floor(info.width / 2), Math.floor(info.height / 2))).toBe(255) // body
    let magentaFringe = 0
    for (let i = 0; i < info.width * info.height; i++) {
      const [r, g, b, a] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, data[i * 4 + 3]!]
      if (a > 24 && Math.min(r, b) - g > 40) magentaFringe++
    }
    expect(magentaFringe).toBe(0)
  })

  it('rejects a "transparent" image whose background is not the key colour', async () => {
    const opaque = solidPng(64, 64, [200, 200, 200, 255])
    await expect(processTransparent(opaque, 'magenta', 'icon')).rejects.toThrow(/key colour/)
  })
})
