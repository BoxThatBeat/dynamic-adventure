import sharp from 'sharp'
import { IMAGE_DIMENSIONS_1K } from '../config/models'
import { encodePng, sha256 } from './media'
import type { AspectRatio, ImageData } from './types'

/**
 * Deterministic placeholder art for MockGemini, so the whole image pipeline (sizes, chroma
 * keying, trimming, layering in the browser) runs in tests and the emulator without paid calls.
 *   - backgrounds: a hash-coloured sky/ground scene with a few silhouettes, at the real 1K size
 *     for the requested aspect ratio;
 *   - when the prompt asks for a flat chroma-key background (#FF00FF / #00FF00), a simple
 *     anti-aliased figure (or object) on that colour, with slight noise and a soft shadow like a
 *     real model tends to add;
 *   - edits: the source image with a visible mark (scorch blotch on backgrounds, red slash on
 *     keyed sprites) so scars and variants are recognisable.
 */

type RGB = [number, number, number]

class Raster {
  readonly data: Uint8Array
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height * 4)
  }

  static from(data: Uint8Array, width: number, height: number): Raster {
    const r = new Raster(width, height)
    r.data.set(data)
    return r
  }

  blend(x: number, y: number, c: RGB, a: number): void {
    if (a <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const o = (y * this.width + x) * 4
    const d = this.data
    d[o] = d[o]! + (c[0] - d[o]!) * a
    d[o + 1] = d[o + 1]! + (c[1] - d[o + 1]!) * a
    d[o + 2] = d[o + 2]! + (c[2] - d[o + 2]!) * a
    d[o + 3] = 255
  }

  /** Fill with a vertical gradient between rows y0..y1 (fractions). */
  gradient(top: RGB, bottom: RGB, y0 = 0, y1 = 1): void {
    const from = Math.round(y0 * this.height)
    const to = Math.round(y1 * this.height)
    for (let y = from; y < to; y++) {
      const t = (y - from) / Math.max(1, to - from - 1)
      const c: RGB = [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t]
      for (let x = 0; x < this.width; x++) this.blend(x, y, c, 1)
    }
  }

  /** Anti-aliased filled ellipse (px units). */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, alpha = 1): void {
    const x0 = Math.floor(cx - rx - 1)
    const x1 = Math.ceil(cx + rx + 1)
    const y0 = Math.floor(cy - ry - 1)
    const y1 = Math.ceil(cy + ry + 1)
    const m = Math.min(rx, ry)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx
        const dy = (y + 0.5 - cy) / ry
        const d = (Math.sqrt(dx * dx + dy * dy) - 1) * m
        this.blend(x, y, c, Math.min(1, Math.max(0, 0.5 - d)) * alpha)
      }
    }
  }

  /** Anti-aliased rounded rectangle (px units). */
  roundRect(x: number, y: number, w: number, h: number, radius: number, c: RGB, alpha = 1): void {
    const r = Math.min(radius, w / 2, h / 2)
    for (let py = Math.floor(y - 1); py <= Math.ceil(y + h + 1); py++) {
      for (let px = Math.floor(x - 1); px <= Math.ceil(x + w + 1); px++) {
        const qx = Math.abs(px + 0.5 - (x + w / 2)) - (w / 2 - r)
        const qy = Math.abs(py + 0.5 - (y + h / 2)) - (h / 2 - r)
        const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
        this.blend(px, py, c, Math.min(1, Math.max(0, 0.5 - outside)) * alpha)
      }
    }
  }

  png(): Buffer {
    return encodePng(this.width, this.height, this.data)
  }
}

/** Deterministic pseudo-random numbers from a hash string. */
function prng(hash: string): () => number {
  let s = parseInt(hash.slice(0, 8), 16) >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) % 100000) / 100000
  }
}

function hsl(h: number, s: number, l: number): RGB {
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const a = s * Math.min(l, 1 - l)
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}

const shade = (c: RGB, f: number): RGB => [c[0] * f, c[1] * f, c[2] * f]

export function dimensionsFor(aspectRatio: AspectRatio | undefined): { width: number; height: number } {
  return (IMAGE_DIMENSIONS_1K as Record<string, { width: number; height: number }>)[aspectRatio ?? '1:1'] ?? IMAGE_DIMENSIONS_1K['1:1']
}

export function requestedKey(prompt: string): RGB | null {
  if (/#ff00ff/i.test(prompt)) return [255, 0, 255]
  if (/#00ff00/i.test(prompt)) return [0, 255, 0]
  return null
}

/** Keep a colour away from the key hue (so the mock never paints key-coloured subjects). */
function avoidKey(c: RGB, key: RGB): RGB {
  if (key[1] === 0) return [c[0], Math.max(c[1], Math.min(c[0], c[2]) + 20), c[2]] // magenta: G ≥ min(R,B)
  return [c[0], Math.min(c[1], Math.max(c[0], c[2]) - 20), c[2]] // green: G ≤ max(R,B)
}

export function mockBackground(prompt: string, aspectRatio?: AspectRatio): Buffer {
  const { width, height } = dimensionsFor(aspectRatio)
  const hash = sha256('mock-bg', prompt)
  const rand = prng(hash)
  const hue = rand() * 360
  const r = new Raster(width, height)
  const horizon = height > width ? 0.5 : 0.62
  r.gradient(hsl(hue, 0.45, 0.22), hsl(hue + 30, 0.5, 0.55), 0, horizon)
  r.gradient(hsl(hue + 160, 0.3, 0.32), hsl(hue + 170, 0.35, 0.14), horizon, 1)
  const unit = Math.min(width, height)
  r.ellipse(width * (0.2 + rand() * 0.6), height * horizon * 0.35, unit * 0.07, unit * 0.07, hsl(hue + 60, 0.6, 0.85))
  const silhouette = hsl(hue + 200, 0.25, 0.12)
  for (let i = 0; i < 7; i++) {
    const w = width * (0.06 + rand() * 0.12)
    const h = height * (0.08 + rand() * 0.22)
    const x = rand() * width
    if (rand() < 0.5) r.roundRect(x - w / 2, height * horizon - h, w, h + 2, w * 0.1, silhouette)
    else r.ellipse(x, height * horizon - h * 0.4, w * 0.6, h * 0.6, shade(silhouette, 1.3))
  }
  r.roundRect(0, height * horizon - 1, width, 3, 0, shade(silhouette, 0.8))
  return r.png()
}

/** A figure (or, for item icons, an object) on a flat key colour. */
export function mockChromaSubject(prompt: string, aspectRatio: AspectRatio | undefined, key: RGB): Buffer {
  const { width, height } = dimensionsFor(aspectRatio)
  const hash = sha256('mock-subject', prompt)
  const rand = prng(hash)
  const r = new Raster(width, height)
  // Not perfectly flat, like a real model: slight noise around the key colour.
  for (let i = 0; i < width * height; i++) {
    const n = Math.round((rand() - 0.5) * 10)
    r.data[i * 4] = Math.max(0, Math.min(255, key[0] + n - (key[0] ? 4 : 0)))
    r.data[i * 4 + 1] = Math.max(0, Math.min(255, key[1] + n - (key[1] ? 4 : 0)))
    r.data[i * 4 + 2] = Math.max(0, Math.min(255, key[2] + n - (key[2] ? 4 : 0)))
    r.data[i * 4 + 3] = 255
  }
  const hue = rand() * 360
  const main = avoidKey(hsl(hue, 0.55, 0.45), key)
  const accent = avoidKey(hsl(hue + 140, 0.5, 0.6), key)
  const outline: RGB = [24, 22, 28]
  const icon = /inventory item icon/i.test(prompt)
  if (icon) {
    const cx = width / 2
    const cy = height / 2
    r.ellipse(cx, cy, width * 0.33, height * 0.33, outline)
    r.ellipse(cx, cy, width * 0.31, height * 0.31, main)
    r.ellipse(cx - width * 0.08, cy - height * 0.08, width * 0.1, height * 0.1, accent)
    return r.png()
  }
  const cx = width / 2
  const top = height * 0.08
  const h = height * 0.84
  const skin = avoidKey(hsl(25 + rand() * 20, 0.45, 0.62), key)
  // soft cast shadow on the "floor" (the kind of thing the keyer must cope with)
  r.ellipse(cx, top + h, width * 0.22, height * 0.025, shade(key, 0.55), 0.6)
  const part = (x: number, y: number, w: number, hh: number, rad: number, c: RGB) => {
    r.roundRect(x - 4, y - 4, w + 8, hh + 8, rad + 4, outline)
    r.roundRect(x, y, w, hh, rad, c)
  }
  // legs, body, arms, head
  part(cx - width * 0.13, top + h * 0.62, width * 0.1, h * 0.38, width * 0.04, shade(main, 0.6))
  part(cx + width * 0.03, top + h * 0.62, width * 0.1, h * 0.38, width * 0.04, shade(main, 0.6))
  part(cx - width * 0.27, top + h * 0.26, width * 0.08, h * 0.36, width * 0.04, main)
  part(cx + width * 0.19, top + h * 0.26, width * 0.08, h * 0.36, width * 0.04, main)
  part(cx - width * 0.18, top + h * 0.22, width * 0.36, h * 0.44, width * 0.08, main)
  r.roundRect(cx - width * 0.18, top + h * 0.4, width * 0.36, h * 0.05, 2, accent)
  r.ellipse(cx, top + h * 0.11, width * 0.14, h * 0.11, outline)
  r.ellipse(cx, top + h * 0.11, width * 0.13 - 2, h * 0.11 - 4, skin)
  r.ellipse(cx - width * 0.05, top + h * 0.1, width * 0.015, h * 0.012, outline)
  r.ellipse(cx + width * 0.05, top + h * 0.1, width * 0.015, h * 0.012, outline)
  return r.png()
}

/** Edit: background → dark scorch blotch; keyed sprite → red slash across the subject only. */
export async function mockEdit(prompt: string, source: ImageData): Promise<Buffer> {
  const { data, info } = await sharp(source.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const r = Raster.from(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height)
  const rand = prng(sha256('mock-edit', prompt, source.data))
  const key = requestedKey(prompt)
  if (key) {
    const isKey = (x: number, y: number) => {
      const o = (y * r.width + x) * 4
      const d = r.data
      return key[1] === 0 ? Math.min(d[o]!, d[o + 2]!) - d[o + 1]! > 80 : d[o + 1]! - Math.max(d[o]!, d[o + 2]!) > 80
    }
    const slope = 0.4 + rand() * 0.4
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) {
        const dist = Math.abs(y - r.height * 0.45 - (x - r.width / 2) * slope)
        if (dist < r.height * 0.025 && !isKey(x, y)) r.blend(x, y, [190, 20, 30], 1)
      }
    }
  } else {
    const unit = Math.min(r.width, r.height)
    const cx = r.width * (0.2 + rand() * 0.6)
    const cy = r.height * (0.3 + rand() * 0.4)
    r.ellipse(cx, cy, unit * 0.2, unit * 0.12, [20, 14, 10], 0.55)
    r.ellipse(cx, cy, unit * 0.11, unit * 0.07, [8, 6, 4], 0.7)
  }
  return r.png()
}
