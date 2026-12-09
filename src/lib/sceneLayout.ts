import { DEFAULT_SLOTS, SPRITE_HEIGHT, type Orientation, type Rect, type SlotPosition } from '@adventure/shared'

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
  /** M20: px of the scene box covered at the top and bottom by overlays (header, story sheet); see spriteBox. */
  stage?: { top: number; bottom: number }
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
 * M20: the feet never sit lower than this share of the scene box's height. Slot feet are on the
 * picture's ground line near its bottom (balance.ts DEFAULT_SLOTS); a scene box wider than the
 * picture (a tablet or a square desktop window in portrait) crops the picture's top and bottom, and
 * the characters would otherwise stand below the visible edge.
 */
export const FEET_MAX_Y = 0.97
/** M20: gap (px) kept between the feet and whatever covers the scene's bottom (a tablet's story sheet). */
const FEET_ABOVE_COVER = 6
/** M20: a character squeezed between header and story sheet keeps at least this share of its height. */
const MIN_SQUEEZE = 0.6

/**
 * Box of a character sprite standing at a slot: feet on (x, y), height = SPRITE_HEIGHT × scale
 * of the displayed image height, width from the sprite's aspect (width / height). M20: the feet
 * stay on screen (FEET_MAX_Y) and above what covers the scene's bottom (`layout.stage`: the story
 * sheet of a tablet in portrait), and a character lifted that way is shortened (to MIN_SQUEEZE at
 * most) so its head stays under the header. Where nothing covers the scene (phone, desktop) the
 * feet are simply on the slot.
 */
export function spriteBox(layout: CoverLayout, slot: SlotPosition, orientation: Orientation, spriteAspect: number): SpriteBox {
  const at = toScreen(layout, slot.x, slot.y)
  const H = layout.container.height
  const stage = layout.stage ?? { top: 0, bottom: 0 }
  const lowest = Math.min(H * FEET_MAX_Y, stage.bottom > 0 ? H - stage.bottom - FEET_ABOVE_COVER : Infinity)
  // Everyone is lifted by the same amount (the front ground line onto `lowest`), so the ones
  // standing behind stay behind.
  const ground = toScreen(layout, 0, Math.max(...DEFAULT_SLOTS.map((d) => d[orientation].y))).y
  const lift = Math.max(0, ground - lowest, at.y - lowest)
  const feet = { x: at.x, y: at.y - lift }
  const natural = SPRITE_HEIGHT[orientation] * slot.scale * layout.image.height
  const height = feet.y < at.y ? Math.min(natural, Math.max(natural * MIN_SQUEEZE, feet.y - stage.top)) : natural
  const width = height * spriteAspect
  return { left: feet.x - width / 2, top: feet.y - height, width, height, head: { x: feet.x, y: feet.y - height }, feet }
}

/** Smallest comfortable touch target (px). */
export const MIN_TAP = 44

/**
 * Tap area for a (possibly tiny) visible box: grown around its centre to at least `min` px on
 * each side, then kept inside the scene box. The visible outline still uses the real box.
 */
export function hitBox(layout: CoverLayout, box: Box, min = MIN_TAP): Box {
  const width = Math.min(Math.max(box.width, min), layout.container.width)
  const height = Math.min(Math.max(box.height, min), layout.container.height)
  const cx = box.left + box.width / 2
  const cy = box.top + box.height / 2
  const left = Math.min(Math.max(cx - width / 2, 0), layout.container.width - width)
  const top = Math.min(Math.max(cy - height / 2, 0), layout.container.height - height)
  return { left, top, width, height }
}

/** A screen rectangle (getBoundingClientRect shape). */
export interface ScreenRect {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * How much of the scene's top and bottom is covered by overlays (the translucent header and the
 * story sheet on phones). Overlays beside the scene (the desktop story column) do not count:
 * only overlays spanning at least half the scene's width.
 */
export function obscuredInsets(scene: ScreenRect, overlays: readonly (ScreenRect | null)[]): { top: number; bottom: number } {
  const sceneW = scene.right - scene.left
  let top = 0
  let bottom = 0
  for (const o of overlays) {
    if (!o || sceneW <= 0) continue
    const overlap = Math.min(o.right, scene.right) - Math.max(o.left, scene.left)
    if (overlap < sceneW / 2 || o.bottom <= scene.top || o.top >= scene.bottom) continue
    if (o.top <= scene.top + 1) top = Math.max(top, o.bottom - scene.top)
    else if (o.bottom >= scene.bottom - 1) bottom = Math.max(bottom, scene.bottom - o.top)
  }
  const h = scene.bottom - scene.top
  return { top: Math.max(0, Math.min(top, h)), bottom: Math.max(0, Math.min(bottom, h)) }
}
