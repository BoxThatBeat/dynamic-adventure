import { describe, expect, it } from 'vitest'
import { alphaBounds, chooseKeyColor, chromaKey, keyExcess, type KeyColor } from './chroma'

type RGB = [number, number, number]

/**
 * Synthetic test image: a key-coloured background (optionally noisy and off-nominal) with an
 * anti-aliased disc of `subject` colour, blended into the background at the edge exactly as a
 * renderer would. Returns the pixels and the true coverage of each pixel.
 */
function disc(w: number, h: number, bg: RGB, subject: RGB, opts: { r?: number; noise?: number; seed?: number } = {}) {
  const data = new Uint8Array(w * h * 4)
  const cover = new Float32Array(w * h)
  const r = opts.r ?? Math.min(w, h) * 0.3
  let s = opts.seed ?? 7
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * (opts.noise ?? 0)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) - r
      const a = Math.min(1, Math.max(0, 0.5 - d))
      const i = y * w + x
      cover[i] = a
      for (let c = 0; c < 3; c++) {
        const b = Math.max(0, Math.min(255, bg[c]! + rand()))
        data[i * 4 + c] = Math.round(subject[c]! * a + b * (1 - a))
      }
      data[i * 4 + 3] = 255
    }
  }
  return { data, cover, r }
}

function check(key: KeyColor, bg: RGB, subject: RGB, noise = 0) {
  const w = 120
  const h = 100
  const { data, cover } = disc(w, h, bg, subject, { noise })
  const out = chromaKey(data, w, h, key).data
  let maxSpill = -Infinity
  const problems: string[] = []
  for (let i = 0; i < w * h; i++) {
    const a = out[i * 4 + 3]!
    const dist = Math.hypot((i % w) + 0.5 - w / 2, Math.floor(i / w) + 0.5 - h / 2)
    if (cover[i] === 0 && dist > 40 && a !== 0) problems.push(`background pixel ${i} has alpha ${a}`)
    const rgb = [out[i * 4], out[i * 4 + 1], out[i * 4 + 2]]
    // interior keeps its exact colour, fully opaque
    if (cover[i] === 1 && dist < 25 && (a !== 255 || rgb.join() !== subject.join())) problems.push(`interior pixel ${i} changed: ${rgb} a=${a}`)
    if (a > 0) maxSpill = Math.max(maxSpill, keyExcess(out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!, key))
  }
  expect(problems.slice(0, 5)).toEqual([])
  return { out, maxSpill, w, h }
}

describe('chroma keying', () => {
  it('picks magenta unless the subject is described in pink/purple tones', () => {
    expect(chooseKeyColor('a green goblin with a mossy club')).toBe('magenta')
    expect(chooseKeyColor('a witch in a violet cloak')).toBe('green')
    expect(chooseKeyColor('Neon-lit android')).toBe('green')
  })

  it('removes a magenta background, keeps the subject exact and leaves no magenta fringe', () => {
    const { maxSpill } = check('magenta', [255, 0, 255], [40, 120, 200])
    expect(maxSpill).toBeLessThanOrEqual(0)
  })

  it('copes with an off-nominal, noisy key colour like real model output', () => {
    const { maxSpill } = check('magenta', [236, 18, 228], [200, 170, 60], 14)
    expect(maxSpill).toBeLessThanOrEqual(0)
  })

  it('keys green screens and despills green from the edge', () => {
    const { maxSpill } = check('green', [10, 245, 20], [180, 40, 160], 8)
    expect(maxSpill).toBeLessThanOrEqual(0)
  })

  it('edge pixels get partial alpha and un-mixed colour (no dark or key-tinted halo)', () => {
    const w = 120
    const h = 100
    const subject: RGB = [230, 200, 40]
    const { data, cover } = disc(w, h, [255, 0, 255], subject)
    const out = chromaKey(data, w, h, 'magenta').data
    let partial = 0
    const problems: string[] = []
    for (let i = 0; i < w * h; i++) {
      const a = out[i * 4 + 3]!
      // colour of semi-transparent pixels stays close to the subject colour
      const dist = Math.hypot(out[i * 4]! - subject[0], out[i * 4 + 1]! - subject[1], out[i * 4 + 2]! - subject[2])
      if (a > 0 && a < 255) partial++
      if (a > 0 && a < 255 && dist >= 60) problems.push(`edge pixel ${i} tinted (distance ${dist.toFixed(0)})`)
      if (cover[i]! > 0.95 && a <= 120) problems.push(`covered pixel ${i} too transparent (${a})`)
    }
    expect(problems.slice(0, 5)).toEqual([])
    expect(partial).toBeGreaterThan(50) // feathered, not a hard stair-step edge
  })

  it('keeps hairline details (a 1 px dark line) opaque and dark', () => {
    const w = 40
    const h = 20
    const data = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set(Math.floor(i / w) === 10 ? [20, 20, 24, 255] : [255, 0, 255, 255], i * 4)
    const out = chromaKey(data, w, h, 'magenta', { feather: false }).data
    for (let x = 0; x < w; x++) {
      const o = (10 * w + x) * 4
      expect(out[o + 3]).toBe(255)
      expect(Math.max(out[o]!, out[o + 1]!, out[o + 2]!)).toBeLessThan(40)
      expect(out[(5 * w + x) * 4 + 3]).toBe(0)
    }
  })

  it('makes a soft cast shadow semi-transparent and dark instead of tinted', () => {
    const w = 60
    const h = 40
    const { data } = disc(w, h, [255, 0, 255], [140, 0, 140], { r: 12 }) // darker key = shadow
    const out = chromaKey(data, w, h, 'magenta').data
    const centre = ((h / 2) * w + w / 2) * 4
    expect(out[centre + 3]).toBeGreaterThan(0)
    expect(out[centre + 3]).toBeLessThan(200)
    expect(keyExcess(out[centre]!, out[centre + 1]!, out[centre + 2]!, 'magenta')).toBeLessThanOrEqual(0)
  })

  it('reports how well the border matched the key (detects ignored instructions)', () => {
    const { data } = disc(80, 80, [250, 250, 250], [40, 40, 40])
    const res = chromaKey(data, 80, 80, 'magenta')
    expect(res.estimate.borderMatch).toBe(0)
    expect(res.transparentShare).toBe(0)
    const good = chromaKey(disc(80, 80, [255, 0, 255], [40, 40, 40]).data, 80, 80, 'magenta')
    expect(good.estimate.borderMatch).toBe(1)
    expect(good.transparentShare).toBeGreaterThan(0.5)
  })

  it('trims to the visible content with padding', () => {
    const w = 120
    const h = 100
    const { data, r } = disc(w, h, [255, 0, 255], [10, 10, 10])
    const out = chromaKey(data, w, h, 'magenta').data
    const b = alphaBounds(out, w, h)!
    expect(b.left).toBeGreaterThanOrEqual(Math.floor(w / 2 - r) - 3)
    expect(b.left).toBeLessThanOrEqual(Math.floor(w / 2 - r))
    expect(b.width).toBeGreaterThanOrEqual(Math.round(2 * r) - 2)
    expect(b.width).toBeLessThanOrEqual(Math.round(2 * r) + 6)
    expect(alphaBounds(new Uint8Array(16), 2, 2)).toBeNull()
  })
})
