/**
 * Chroma keying for sprites and item icons. The image model has no transparent output (checked
 * against the docs in M0 and M3), so transparent assets are painted on a flat key colour and
 * keyed out here. Pure functions over raw RGBA (no sharp), so they are unit-testable on
 * synthetic images; process.ts does the decoding/encoding.
 *
 * Method (per pixel):
 *   - "key excess" e measures how much a pixel leans towards the key colour:
 *       magenta: min(R, B) − G        green: G − max(R, B)
 *     normalised by the excess of the actual background colour (estimated from the border, as
 *     the model never paints exactly #FF00FF). For an edge pixel mixing subject C with key K at
 *     coverage a, e ≈ (1 − a)·e(K), so 1 − e/e(K) recovers the coverage.
 *   - coverage → alpha with a dead zone at both ends (background noise → 0, subject → 1),
 *   - edge pixels are refined against nearby interior colours C: solving P = a·C + (1 − a)·K
 *     gives an unbiased alpha, and C replaces the key-contaminated colour (no fringe at all);
 *     where no interior colour fits (thin details, shadows) colours are un-mixed with the raw
 *     coverage and any key excess left is removed (despill),
 *   - the matte is feathered with a 3×3 blur so edges stay smooth after downscaling.
 */

export type KeyColor = 'magenta' | 'green'

export const KEY_COLORS: Record<KeyColor, { rgb: [number, number, number]; hex: string; name: string }> = {
  magenta: { rgb: [255, 0, 255], hex: '#FF00FF', name: 'magenta' },
  green: { rgb: [0, 255, 0], hex: '#00FF00', name: 'green' },
}

const PINKISH = /\b(pink|magenta|fuchsia|purple|violet|lilac|lavender|mauve|orchid|plum|amethyst|rose|neon)\b/i

/**
 * Magenta by default: it almost never occurs in characters or props, while green does (goblins,
 * orcs, slimes, plants, uniforms). Subjects described with pink/purple tones get green instead.
 */
export function chooseKeyColor(text: string): KeyColor {
  return PINKISH.test(text) ? 'green' : 'magenta'
}

export function keyExcess(r: number, g: number, b: number, key: KeyColor): number {
  return key === 'magenta' ? Math.min(r, b) - g : g - Math.max(r, b)
}

export interface KeyEstimate {
  rgb: [number, number, number]
  /** Key excess of the estimated background colour (> 0). */
  excess: number
  /** Share of border pixels that look like the key colour (0–1). */
  borderMatch: number
}

/** Median colour of the border pixels that lean towards the key colour. */
export function estimateKey(data: Uint8Array, width: number, height: number, key: KeyColor, ring = 4): KeyEstimate {
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  let total = 0
  const r = Math.max(1, Math.min(ring, Math.floor(Math.min(width, height) / 4)))
  const visit = (x: number, y: number) => {
    total++
    const o = (y * width + x) * 4
    const pr = data[o]!
    const pg = data[o + 1]!
    const pb = data[o + 2]!
    if (keyExcess(pr, pg, pb, key) > 96) {
      rs.push(pr)
      gs.push(pg)
      bs.push(pb)
    }
  }
  for (let y = 0; y < height; y++) {
    const edgeRow = y < r || y >= height - r
    for (let x = 0; x < width; x++) if (edgeRow || x < r || x >= width - r) visit(x, y)
  }
  const median = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]!
  }
  const nominal = KEY_COLORS[key].rgb
  const rgb: [number, number, number] = rs.length >= 8 ? [median(rs), median(gs), median(bs)] : [...nominal]
  const excess = Math.max(64, keyExcess(rgb[0], rgb[1], rgb[2], key))
  return { rgb, excess, borderMatch: total ? rs.length / total : 0 }
}

export interface ChromaOptions {
  /** Normalised excess at or below which a pixel is fully opaque. */
  opaqueBelow?: number
  /** Normalised excess at or above which a pixel is fully transparent. */
  transparentAbove?: number
  /** Pixels to choke the matte by (0 or 1; default 0). */
  choke?: 0 | 1
  /** Apply a 3×3 feather to the matte. */
  feather?: boolean
}

export interface ChromaResult {
  /** New straight-alpha RGBA buffer (fully transparent pixels are black). */
  data: Uint8Array
  estimate: KeyEstimate
  /** Share of pixels that ended fully transparent. */
  transparentShare: number
}

/** Key out the background of an RGBA image painted on `key`. */
export function chromaKey(src: Uint8Array, width: number, height: number, key: KeyColor, options: ChromaOptions = {}): ChromaResult {
  const lo = options.opaqueBelow ?? 0.18
  const hi = options.transparentAbove ?? 0.82
  const choke = options.choke ?? 0
  const feather = options.feather ?? true
  const n = width * height
  const estimate = estimateKey(src, width, height, key)
  const [kr, kg, kb] = estimate.rgb

  // 1. raw coverage from the key excess
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const o = i * 4
    const k = keyExcess(src[o]!, src[o + 1]!, src[o + 2]!, key) / estimate.excess
    const a = (hi - k) / (hi - lo)
    raw[i] = (a <= 0 ? 0 : a >= 1 ? 1 : a) * (src[o + 3]! / 255)
  }

  // 2. edge pixels: known-foreground estimate. The excess-based coverage is biased for subjects
  //    whose colour leans away from the key (e.g. yellow on magenta), so for every pixel that is
  //    not deep inside the subject, find nearby interior ("core") colours C and solve
  //    P = a·C + (1 − a)·K for a; the best-fitting C becomes the pixel's colour. Pixels with no
  //    good fit (thin details, shadows) fall back to un-mixing with the raw coverage + despill.
  const solid = new Float32Array(n)
  for (let i = 0; i < n; i++) solid[i] = raw[i]! >= 0.98 ? 1 : 0
  const core = filter3x3(solid, width, height, 'min')
  const coverage = new Float32Array(raw)
  const rgb = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = src[i * 4]!
    rgb[i * 3 + 1] = src[i * 4 + 1]!
    rgb[i * 3 + 2] = src[i * 4 + 2]!
  }
  const R = 3
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (raw[i]! <= 0 || core[i]! > 0) continue
      const o = i * 4
      const pr = src[o]! - kr
      const pg = src[o + 1]! - kg
      const pb = src[o + 2]! - kb
      let bestErr = Infinity
      let bestA = 0
      let bestJ = -1
      for (let yy = Math.max(0, y - R); yy <= Math.min(height - 1, y + R); yy++) {
        for (let xx = Math.max(0, x - R); xx <= Math.min(width - 1, x + R); xx++) {
          const j = yy * width + xx
          if (core[j]! <= 0) continue
          const dr = src[j * 4]! - kr
          const dg = src[j * 4 + 1]! - kg
          const db = src[j * 4 + 2]! - kb
          const denom = dr * dr + dg * dg + db * db
          if (denom < 900) continue
          let a = (pr * dr + pg * dg + pb * db) / denom
          a = a < 0 ? 0 : a > 1 ? 1 : a
          const er = pr - a * dr
          const eg = pg - a * dg
          const eb = pb - a * db
          const err = er * er + eg * eg + eb * eb
          if (err < bestErr) {
            bestErr = err
            bestA = a
            bestJ = j
          }
        }
      }
      if (bestJ >= 0 && bestErr <= 30 * 30) {
        coverage[i] = bestA
        rgb[i * 3] = src[bestJ * 4]!
        rgb[i * 3 + 1] = src[bestJ * 4 + 1]!
        rgb[i * 3 + 2] = src[bestJ * 4 + 2]!
        continue
      }
      // fallback: un-mix with the raw coverage, then remove any key excess left (despill)
      const a = Math.max(raw[i]!, 0.15)
      let r = src[o]!
      let g = src[o + 1]!
      let b = src[o + 2]!
      if (a < 1) {
        r = clamp255((r - (1 - a) * kr) / a)
        g = clamp255((g - (1 - a) * kg) / a)
        b = clamp255((b - (1 - a) * kb) / a)
      }
      const spill = keyExcess(r, g, b, key)
      if (spill > 0) {
        if (key === 'magenta') {
          r -= spill
          b -= spill
        } else {
          g -= spill
        }
      }
      rgb[i * 3] = r
      rgb[i * 3 + 1] = g
      rgb[i * 3 + 2] = b
    }
  }

  // 3. matte: optional choke, then a 3×3 feather to smooth stair-steps
  let matte: Float32Array = coverage
  if (choke) matte = filter3x3(matte, width, height, 'min')
  if (feather) matte = filter3x3(matte, width, height, 'mean')

  const out = new Uint8Array(n * 4)
  let transparent = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const alpha = Math.round(matte[i]! * 255)
      if (alpha <= 0) {
        transparent++
        continue
      }
      // Pixels that were (almost) pure key in the raw matte but gained alpha from feathering
      // have no colour of their own: borrow it from the most solid neighbour within 2 px.
      let from = i
      if (coverage[i]! < 0.15) {
        let best = coverage[i]!
        for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++) {
          for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
            const j = yy * width + xx
            if (coverage[j]! > best) {
              best = coverage[j]!
              from = j
            }
          }
        }
      }
      const o = i * 4
      out[o] = rgb[from * 3]!
      out[o + 1] = rgb[from * 3 + 1]!
      out[o + 2] = rgb[from * 3 + 2]!
      out[o + 3] = alpha
    }
  }
  return { data: out, estimate, transparentShare: transparent / n }
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v)
}

/** 3×3 neighbourhood filter with edge clamping. */
function filter3x3(src: Float32Array, width: number, height: number, mode: 'min' | 'max' | 'mean'): Float32Array {
  const out = new Float32Array(src.length)
  for (let y = 0; y < height; y++) {
    const y0 = y > 0 ? y - 1 : y
    const y1 = y < height - 1 ? y + 1 : y
    for (let x = 0; x < width; x++) {
      const x0 = x > 0 ? x - 1 : x
      const x1 = x < width - 1 ? x + 1 : x
      let acc = mode === 'min' ? Infinity : mode === 'max' ? -Infinity : 0
      let count = 0
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width
        for (let xx = x0; xx <= x1; xx++) {
          const v = src[row + xx]!
          if (mode === 'min') acc = v < acc ? v : acc
          else if (mode === 'max') acc = v > acc ? v : acc
          else acc += v
          count++
        }
      }
      out[y * width + x] = mode === 'mean' ? acc / count : acc
    }
  }
  return out
}

export interface Bounds {
  left: number
  top: number
  width: number
  height: number
}

/** Bounding box of pixels with alpha above `threshold`, padded; null if nothing is visible. */
export function alphaBounds(data: Uint8Array, width: number, height: number, threshold = 16, pad = 2): Bounds | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! > threshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  const left = Math.max(0, minX - pad)
  const top = Math.max(0, minY - pad)
  return { left, top, width: Math.min(width, maxX + pad + 1) - left, height: Math.min(height, maxY + pad + 1) - top }
}
