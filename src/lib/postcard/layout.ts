import { SPRITE_HEIGHT, type Orientation, type SlotPosition } from '@adventure/shared'

/**
 * Postcard geometry (M7): pure maths, no canvas. Two fixed export sizes: a tall phone card
 * (1080×1920, fits a phone screen and story formats) and a wide desktop card (1920×1080).
 */

export type PostcardFormat = 'portrait' | 'landscape'

export const POSTCARD_SIZE: Record<PostcardFormat, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1920 },
  landscape: { width: 1920, height: 1080 },
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface TileRect extends Rect {
  hero: boolean
}

export interface PostcardLayout {
  format: PostcardFormat
  width: number
  height: number
  margin: number
  gap: number
  /** Preset, title and outcome. */
  header: Rect
  /** Wide card only: the epilogue text panel. */
  epilogue: Rect | null
  /** Stats, carried items and the game's name. */
  footer: Rect
  /** One per scene, in scene order. */
  tiles: TileRect[]
}

const MARGIN = 56
const GAP = 20

/**
 * Tile rectangles for `count` scenes; `heroIndex` (usually the ending) gets the big tile.
 * Phone: header, the hero across the full width, the rest two per row (an odd last one spans
 * the row), stats at the bottom. Wide: a text column on the left (title, epilogue, stats); on
 * the right the hero takes 2×2 cells of a 3×3 grid, with two tiles beside it and up to three
 * below (fewer scenes: the hero grows).
 */
export function postcardLayout(format: PostcardFormat, count: number, heroIndex = Math.max(0, count - 1)): PostcardLayout {
  const { width, height } = POSTCARD_SIZE[format]
  const n = Math.max(0, Math.floor(count))
  const hero = n ? Math.min(Math.max(0, heroIndex), n - 1) : 0
  const others = Math.max(0, n - 1)
  const rects: Rect[] = [] // hero first, then the others in order
  let header: Rect
  let footer: Rect
  let epilogue: Rect | null = null

  if (format === 'portrait') {
    header = { x: MARGIN, y: MARGIN, w: width - 2 * MARGIN, h: 300 }
    footer = { x: MARGIN, y: height - MARGIN - 210, w: width - 2 * MARGIN, h: 210 }
    const body = { x: MARGIN, y: header.y + header.h + 24, w: width - 2 * MARGIN, h: 0 }
    body.h = footer.y - 24 - body.y
    const rows = Math.ceil(others / 2)
    if (n) {
      const heroH = rows === 0 ? body.h : Math.round(body.h * (rows === 1 ? 0.58 : rows === 2 ? 0.48 : 0.4))
      rects.push({ x: body.x, y: body.y, w: body.w, h: heroH })
      const rowH = rows ? (body.h - heroH - GAP * rows) / rows : 0
      for (let i = 0; i < others; i++) {
        const row = Math.floor(i / 2)
        const alone = i === others - 1 && others % 2 === 1
        const col = i % 2
        const w = alone ? body.w : (body.w - GAP) / 2
        rects.push({ x: body.x + (alone ? 0 : col * (w + GAP)), y: body.y + heroH + GAP + row * (rowH + GAP), w, h: rowH })
      }
    }
  } else {
    const panelW = 600
    header = { x: MARGIN, y: MARGIN, w: panelW, h: 300 }
    footer = { x: MARGIN, y: height - MARGIN - 250, w: panelW, h: 250 }
    epilogue = { x: MARGIN, y: header.y + header.h + 16, w: panelW, h: 0 }
    epilogue.h = footer.y - 24 - epilogue.y
    const area = { x: MARGIN + panelW + 40, y: MARGIN, w: width - MARGIN * 2 - panelW - 40, h: height - MARGIN * 2 }
    if (n) {
      if (others === 0) rects.push({ ...area })
      else if (others <= 2) {
        const heroW = Math.round((area.w - GAP) * (2 / 3))
        rects.push({ x: area.x, y: area.y, w: heroW, h: area.h })
        const sideW = area.w - heroW - GAP
        const sideH = (area.h - GAP * (others - 1)) / others
        for (let i = 0; i < others; i++) rects.push({ x: area.x + heroW + GAP, y: area.y + i * (sideH + GAP), w: sideW, h: sideH })
      } else {
        const cw = (area.w - 2 * GAP) / 3
        const ch = (area.h - 2 * GAP) / 3
        rects.push({ x: area.x, y: area.y, w: cw * 2 + GAP, h: ch * 2 + GAP })
        rects.push({ x: area.x + 2 * (cw + GAP), y: area.y, w: cw, h: ch })
        rects.push({ x: area.x + 2 * (cw + GAP), y: area.y + ch + GAP, w: cw, h: ch })
        const below = others - 2
        const bw = (area.w - GAP * (below - 1)) / below
        for (let i = 0; i < below; i++) rects.push({ x: area.x + i * (bw + GAP), y: area.y + 2 * (ch + GAP), w: bw, h: ch })
      }
    }
  }

  // Map back to scene order: the hero scene gets rects[0], the others take the rest in order.
  const tiles: TileRect[] = []
  let next = 1
  for (let i = 0; i < n; i++) {
    const r = i === hero ? rects[0]! : rects[next++]!
    tiles.push({ ...round(r), hero: i === hero })
  }
  return { format, width, height, margin: MARGIN, gap: GAP, header, epilogue, footer, tiles }
}

function round(r: Rect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }
}

// ---------------------------------------------------------------- composing a scene in a tile

/** Nominal background aspect (width / height) per orientation, for placement without an image. */
export const NOMINAL_ASPECT: Record<Orientation, number> = { portrait: 9 / 16, landscape: 16 / 9 }

/**
 * What must stay visible in a scene (0–1 of the background): where the characters stand, or
 * the part of the picture that matters when nobody does (portrait art keeps its lower half as
 * plain floor for the phone's story sheet, so its upper band is the scene).
 */
export function interestBox(orientation: Orientation, sprites: readonly { position: SlotPosition; aspect: number }[], imageAspect: number): Rect {
  const base: Rect = orientation === 'portrait' ? { x: 0, y: 0.06, w: 1, h: 0.52 } : { x: 0, y: 0.1, w: 1, h: 0.8 }
  if (!sprites.length) return base
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const s of sprites) {
    const h = SPRITE_HEIGHT[orientation] * s.position.scale
    // Sprite width in image-width units: height (image-height units) × aspect / image aspect.
    const w = (h * s.aspect) / imageAspect
    left = Math.min(left, s.position.x - w / 2)
    right = Math.max(right, s.position.x + w / 2)
    top = Math.min(top, s.position.y - h)
    bottom = Math.max(bottom, s.position.y)
  }
  // Breathing room around the group, and never narrower than half the picture.
  const padX = 0.08
  const padY = 0.06
  left = Math.max(0, left - padX)
  right = Math.min(1, right + padX)
  top = Math.max(0, top - padY)
  bottom = Math.min(1, bottom + padY)
  if (right - left < 0.5) {
    const mid = (left + right) / 2
    left = Math.max(0, Math.min(0.5, mid - 0.25))
    right = left + 0.5
  }
  // Keep the base band in view too (it holds the painted features).
  top = Math.min(top, base.y)
  bottom = Math.max(bottom, Math.min(1, base.y + base.h * 0.8))
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/**
 * Where to draw an image of `imageW × imageH` so it fills `tile` like `object-fit: cover`, but
 * shrinks (leaving bands for a blurred fill) rather than cropping into `interest` (0–1 of the
 * image). `reserveBottom` (px) is the part of the tile a caption covers: the interest box is
 * fitted and centred in the tile above it, while the picture still covers the whole tile when it
 * is big enough. Returns the image rect in canvas pixels and whether it covers the whole tile.
 */
export function fitImage(imageW: number, imageH: number, tile: Rect, interest: Rect, reserveBottom = 0): { rect: Rect; covers: boolean } {
  const iw = Math.max(1, imageW)
  const ih = Math.max(1, imageH)
  const visibleH = Math.max(1, tile.h - Math.max(0, Math.min(reserveBottom, tile.h * 0.6)))
  const cover = Math.max(tile.w / iw, tile.h / ih)
  const fit = Math.min(tile.w / (interest.w * iw), visibleH / (interest.h * ih))
  // Thin bands look like a mistake: crop up to ~8% into the interest box rather than show them.
  const scale = fit >= cover * 0.92 ? cover : fit
  const w = iw * scale
  const h = ih * scale
  // Centre the interest box in the visible area, then keep the image over the tile wherever it
  // is big enough (and inside the visible area when it is not).
  const place = (size: number, tileStart: number, tileSize: number, areaSize: number, focusStart: number, focusSize: number) => {
    const centred = tileStart + areaSize / 2 - (focusStart + focusSize / 2) * size
    if (size <= areaSize) return tileStart + (areaSize - size) / 2
    // Taller than the visible area but not the tile: the focus decides (the bands get the blur).
    if (size <= tileSize) return centred
    return Math.min(tileStart, Math.max(tileStart + tileSize - size, centred))
  }
  const x = place(w, tile.x, tile.w, tile.w, interest.x, interest.w)
  const y = place(h, tile.y, tile.h, visibleH, interest.y, interest.h)
  const covers = w >= tile.w - 0.5 && h >= tile.h - 0.5
  return { rect: { x, y, w, h }, covers }
}

/** A sprite standing at `position` on an image drawn at `image` (canvas px). */
export function spriteRect(image: Rect, position: SlotPosition, orientation: Orientation, aspect: number): Rect {
  const h = SPRITE_HEIGHT[orientation] * position.scale * image.h
  const w = h * aspect
  const feetX = image.x + position.x * image.w
  const feetY = image.y + position.y * image.h
  return { x: feetX - w / 2, y: feetY - h, w, h }
}
