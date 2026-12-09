import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ASSET_KINDS_FOR_TEST, sampleAssetDoc } from '../../test/assetFixtures'
import { describe, expect, it } from 'vitest'
import { ASSET_OUTPUT, IMAGE_DIMENSIONS_1K, IMAGE_SIZE_TIERS, MAX_IMAGE_LONG_EDGE, MAX_IMAGE_SIZE, capImageSize } from '../config/models'
import { RealGemini, type GenAIClientLike } from '../gemini'
import { generationSpec } from './job'

/**
 * The HD cap (README "Screens and image sizes"): no request may ask for more than the 1K tier,
 * whatever the caller passes, on every path (generate and edit, every asset kind and aspect).
 */

function recordingClient() {
  const calls: Array<{ config?: { imageConfig?: { imageSize?: string; aspectRatio?: string } } }> = []
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
  const client: GenAIClientLike = {
    models: {
      generateContent: async (params) => {
        calls.push(params as never)
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] } as never
      },
    },
  }
  return { client, calls }
}

describe('image size cap', () => {
  it('pins the cap to the HD (1K) tier', () => {
    expect(MAX_IMAGE_SIZE).toBe('1K')
    expect(capImageSize('4K')).toBe('1K')
    expect(capImageSize('2K')).toBe('1K')
    expect(capImageSize(undefined)).toBe('1K')
    expect(capImageSize('banana')).toBe('1K')
  })

  it('RealGemini sends an explicit imageSize ≤ the cap on generate and edit, even when asked for 4K', async () => {
    const { client, calls } = recordingClient()
    const gemini = new RealGemini({ client })
    const image = { mimeType: 'image/png', data: Buffer.from('x') }
    for (const aspectRatio of ['9:16', '16:9', '3:4', '1:1'] as const) {
      for (const imageSize of [undefined, '1K', '2K', '4K'] as const) {
        await gemini.generateImage({ prompt: 'p', aspectRatio, ...(imageSize && { imageSize }) })
        await gemini.editImage({ prompt: 'p', image, aspectRatio, ...(imageSize && { imageSize }) })
      }
    }
    expect(calls).toHaveLength(32)
    const cap = IMAGE_SIZE_TIERS.indexOf(MAX_IMAGE_SIZE)
    for (const c of calls) {
      const size = c.config?.imageConfig?.imageSize
      expect(size).toBeDefined()
      expect(IMAGE_SIZE_TIERS.indexOf(size as never)).toBeLessThanOrEqual(cap)
    }
  })

  it('every asset kind is planned at the cap with a known aspect whose 1K pixels fit the HD long edge', () => {
    for (const kind of ASSET_KINDS_FOR_TEST) {
      const doc = sampleAssetDoc(kind)
      const parent = doc.parentId ? sampleAssetDoc(kind === 'room_scar' ? 'background' : 'sprite', { id: doc.parentId, status: 'ready' }) : null
      const spec = generationSpec(doc, parent && { doc: parent, sourcePath: `media/u/a/sources/${parent.id}` })
      expect(spec.imageSize).toBe(MAX_IMAGE_SIZE)
      const dims = IMAGE_DIMENSIONS_1K[spec.aspectRatio as keyof typeof IMAGE_DIMENSIONS_1K]
      expect(dims, `${kind} ${spec.aspectRatio}`).toBeDefined()
      expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(MAX_IMAGE_LONG_EDGE)
    }
    for (const out of Object.values(ASSET_OUTPUT)) expect(Math.max(out.maxWidth, out.maxHeight)).toBeLessThanOrEqual(MAX_IMAGE_LONG_EDGE)
  })

  it('no source file hard-codes a 2K/4K request outside config/models.ts', () => {
    const root = join(__dirname, '..')
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name) && !path.endsWith(join('config', 'models.ts')) && !path.endsWith(join('gemini', 'types.ts'))) {
          if (/['"`](2K|4K)['"`]/.test(readFileSync(path, 'utf8'))) offenders.push(path)
        }
      }
    }
    walk(root)
    expect(offenders).toEqual([])
  })
})
