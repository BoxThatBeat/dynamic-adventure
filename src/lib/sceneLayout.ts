import { SPRITE_HEIGHT, type Orientation, type Rect, type SlotPosition } from '@adventure/shared'

/**
 * Scene geometry. Backgrounds are drawn with CSS `object-fit: cover` (centred) so they fill the
 * scene box on any screen without requesting bigger images. Everything placed on top (sprites,
 * hotspots, speech bubbles) is stored in 0–1 coordinates of the *image*, so it must be mapped
 * through the same cover transform: part of the image may be cropped off-screen.
 */

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface CoverLayout {
  /** Scene box (px). */
  container: { width: number; height: number }
  /** Where the whole image lands (px, relative to the scene box); may extend past its edges. */
  image: Box
}

/** Same maths as `object-fit: cover; object-position: 50% 50%`. */
export function coverLayout(containerWidth: number, containerHeight: number, imageAspect: number): CoverLayout {
  const cw = Math.max(0, containerWidth)
  const ch = Math.max(0, containerHeight)
  const aspect = imageAspect > 0 ? imageAspect : 1
  const scale = Math.max(cw / aspect, ch) // image height in px
  const height = scale
  const width = scale * aspect
  return { container: { width: cw, height: ch }, image: { left: (cw - width) / 2, top: (ch - height) / 2, width, height } }
}

/** 0–1 image coordinates → px in the scene box. */
export function toScreen(layout: CoverLayout, x: number, y: number): { x: number; y: number } {
  return { x: layout.image.left + x * layout.image.width, y: layout.image.top + y * layout.image.height }
}

/** 0–1 image rect (hotspots) → px box in the scene box. */
export function rectToScreen(layout: CoverLayout, rect: Rect): Box {
  const p = toScreen(layout, rect.x, rect.y)
  return { left: p.x, top: p.y, width: rect.w * layout.image.width, height: rect.h * layout.image.height }
}

/** Visible part of a box after the scene box clips it (null if fully off-screen). */
export function clipToContainer(layout: CoverLayout, box: Box): Box | null {
  const left = Math.max(0, box.left)
  const top = Math.max(0, box.top)
  const right = Math.min(layout.container.width, box.left + box.width)
  const bottom = Math.min(layout.container.height, box.top + box.height)
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null
}

export interface SpriteBox extends Box {
  /** Top-centre of the sprite (head), px: where a speech bubble points. */
  head: { x: number; y: number }
  /** Feet baseline centre, px. */
  feet: { x: number; y: number }
}

/**
 * Box of a character sprite standing at a slot: feet on (x, y), height = SPRITE_HEIGHT × scale
 * of the displayed image height, width from the sprite's aspect (width / height).
 */
export function spriteBox(layout: CoverLayout, slot: SlotPosition, orientation: Orientation, spriteAspect: number): SpriteBox {
  const feet = toScreen(layout, slot.x, slot.y)
  const height = SPRITE_HEIGHT[orientation] * slot.scale * layout.image.height
  const width = height * spriteAspect
  return { left: feet.x - width / 2, top: feet.y - height, width, height, head: { x: feet.x, y: feet.y - height }, feet }
}
