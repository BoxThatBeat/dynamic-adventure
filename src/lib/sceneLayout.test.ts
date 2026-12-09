import { DEFAULT_SLOTS, SPRITE_HEIGHT } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { FEET_MAX_Y, clipToContainer, coverLayout, hitBox, obscuredInsets, rectToScreen, spriteBox, toScreen } from './sceneLayout'

describe('cover layout (object-fit: cover maths)', () => {
  it('portrait 9:16 image on a 390×844 phone: height fits, sides are cropped equally', () => {
    const l = coverLayout(390, 844, 9 / 16)
    expect(l.image.height).toBeCloseTo(844)
    expect(l.image.width).toBeCloseTo(474.75)
    expect(l.image.left).toBeCloseTo(-42.375)
    expect(l.image.top).toBeCloseTo(0)
  })

  it('16:9 image on 1920×1080 fills exactly; on a narrower desktop column the sides crop', () => {
    expect(coverLayout(1920, 1080, 16 / 9).image).toMatchObject({ left: 0, top: 0, width: 1920, height: 1080 })
    const col = coverLayout(1440, 1030, 16 / 9)
    expect(col.image.height).toBeCloseTo(1030)
    expect(col.image.left).toBeLessThan(0)
  })

  it('a wide box over a tall image crops top and bottom', () => {
    const l = coverLayout(800, 400, 9 / 16)
    expect(l.image.width).toBe(800)
    expect(l.image.top).toBeCloseTo((400 - 800 / (9 / 16)) / 2)
  })

  it('maps 0–1 image coordinates and rects through the crop', () => {
    const l = coverLayout(390, 844, 9 / 16)
    expect(toScreen(l, 0.5, 0.5)).toEqual({ x: 195, y: 422 })
    expect(toScreen(l, 0, 0).x).toBeCloseTo(-42.375)
    const r = rectToScreen(l, { x: 0.5, y: 0.25, w: 0.2, h: 0.1 })
    expect(r.left).toBeCloseTo(195)
    expect(r.width).toBeCloseTo(94.95)
    expect(r.height).toBeCloseTo(84.4)
    expect(clipToContainer(l, { left: -60, top: 10, width: 40, height: 10 })).toBeNull()
    expect(clipToContainer(l, { left: -10, top: 10, width: 40, height: 10 })).toEqual({ left: 0, top: 10, width: 30, height: 10 })
  })

  it('sprites stand with their feet on the slot and scale with the shown image', () => {
    const l = coverLayout(390, 844, 9 / 16)
    const b = spriteBox(l, { x: 0.5, y: 0.5, scale: 1 }, 'portrait', 0.5)
    expect(b.height).toBeCloseTo(SPRITE_HEIGHT.portrait * 844)
    // M10: clearly larger than the first playtest's sprites (0.27 / 0.45 of the image height).
    expect(SPRITE_HEIGHT.portrait / 0.27).toBeGreaterThanOrEqual(1.35)
    expect(SPRITE_HEIGHT.landscape / 0.45).toBeGreaterThanOrEqual(1.35)
    expect(SPRITE_HEIGHT.portrait / 0.27).toBeLessThanOrEqual(1.5)
    expect(SPRITE_HEIGHT.landscape / 0.45).toBeLessThanOrEqual(1.5)
    expect(b.width).toBeCloseTo(b.height * 0.5)
    expect(b.top + b.height).toBeCloseTo(0.5 * 844)
    expect(b.left + b.width / 2).toBeCloseTo(195)
    expect(b.head).toEqual({ x: b.feet.x, y: b.top })
    const big = spriteBox(coverLayout(1920, 1080, 16 / 9), { x: 0.3, y: 0.9, scale: 1 }, 'landscape', 0.5)
    expect(big.height).toBeCloseTo(SPRITE_HEIGHT.landscape * 1080)
  })

  it('M20: default slots stand the characters in the lower three quarters on phone and desktop; feet stay on a cropped screen', () => {
    // Phone (portrait, full picture) and a desktop scene (landscape, the log beside it).
    for (const [w, h, o] of [[390, 844, 'portrait'], [360, 800, 'portrait'], [1440, 1024, 'landscape'], [1920, 1080, 'landscape']] as const) {
      const l = coverLayout(w, h, o === 'portrait' ? 9 / 16 : 16 / 9)
      for (const slot of DEFAULT_SLOTS.slice(0, 2)) {
        const b = spriteBox(l, slot[o], o, 0.5)
        expect(b.top, `${w}x${h}`).toBeGreaterThanOrEqual(h / 4)
        expect(b.feet.y, `${w}x${h}`).toBeGreaterThanOrEqual(h * 0.8)
        expect(b.feet.y, `${w}x${h}`).toBeLessThanOrEqual(h * FEET_MAX_Y)
      }
    }
    // A square portrait window crops the picture's bottom: the feet are lifted onto the screen.
    const square = coverLayout(900, 900, 9 / 16)
    const b = spriteBox(square, DEFAULT_SLOTS[0].portrait, 'portrait', 0.5)
    expect(b.feet.y).toBeCloseTo(900 * FEET_MAX_Y)
    expect(b.top + b.height).toBeCloseTo(b.feet.y)
    // A tablet in portrait: the story sheet covers the scene's lower part. The characters stand
    // just above it, all lifted alike (the ones behind stay behind), shortened to fit under the header.
    const tablet = { ...coverLayout(820, 1180, 9 / 16), stage: { top: 60, bottom: 660 } }
    const front = spriteBox(tablet, DEFAULT_SLOTS[0].portrait, 'portrait', 0.5)
    const back = spriteBox(tablet, DEFAULT_SLOTS[2].portrait, 'portrait', 0.5)
    expect(front.feet.y).toBeCloseTo(1180 - 660 - 6)
    expect(back.feet.y).toBeLessThan(front.feet.y)
    expect(front.top).toBeGreaterThanOrEqual(60 - 0.01)
    expect(front.height).toBeLessThan(SPRITE_HEIGHT.portrait * tablet.image.height)
    // Nothing covering the bottom (phone, desktop): exactly on the slot.
    const phone = { ...coverLayout(390, 844, 9 / 16), stage: { top: 0, bottom: 80 } }
    expect(spriteBox(phone, DEFAULT_SLOTS[0].portrait, 'portrait', 0.5).feet.y).toBeCloseTo(0.86 * 844)
  })
})

describe('hotspot tap areas and covered screen parts (M4)', () => {
  it('maps a hotspot through the cover crop in portrait and landscape and clips what is cropped off', async () => {
    const { remapRect } = await import('@adventure/shared')
    const portraitRect = { x: 0.62, y: 0.12, w: 0.3, h: 0.14 }
    // Phone portrait: 9:16 image on 390×844 → 474.75 px wide, 42.4 px cropped each side.
    const phone = coverLayout(390, 844, 9 / 16)
    const box = rectToScreen(phone, portraitRect)
    expect(box.left).toBeCloseTo(-42.375 + 0.62 * 474.75)
    expect(box.top).toBeCloseTo(0.12 * 844)
    const clipped = clipToContainer(phone, box)!
    expect(clipped.left + clipped.width).toBe(390) // the right part is cropped off-screen
    // Desktop landscape column (1440×1023): 16:9 image is 1818.7 px wide, centred.
    const desk = coverLayout(1440, 1023, 16 / 9)
    const land = remapRect(portraitRect, 'portrait', 'landscape')
    const dBox = rectToScreen(desk, land)
    expect(dBox.left).toBeCloseTo(desk.image.left + land.x * desk.image.width)
    expect(dBox.top).toBeCloseTo(land.y * 1023)
    expect(clipToContainer(desk, dBox)).not.toBeNull()
    // A hotspot entirely in the cropped margin is not tappable.
    expect(clipToContainer(phone, rectToScreen(phone, { x: 0, y: 0.3, w: 0.05, h: 0.1 }))).toBeNull()
  })

  it('grows small tap areas to 44 px around the centre, inside the scene', () => {
    const l = coverLayout(390, 844, 9 / 16)
    expect(hitBox(l, { left: 100, top: 200, width: 20, height: 10 })).toEqual({ left: 88, top: 183, width: 44, height: 44 })
    expect(hitBox(l, { left: 0, top: 0, width: 10, height: 10 })).toEqual({ left: 0, top: 0, width: 44, height: 44 })
    expect(hitBox(l, { left: 380, top: 830, width: 10, height: 14 })).toEqual({ left: 346, top: 800, width: 44, height: 44 })
    expect(hitBox(l, { left: 10, top: 10, width: 100, height: 80 })).toEqual({ left: 10, top: 10, width: 100, height: 80 })
  })

  it('counts the phone header and story sheet as covered, not the desktop story column', () => {
    const scene = { left: 0, top: 0, right: 390, bottom: 844 }
    expect(obscuredInsets(scene, [{ left: 0, top: 0, right: 390, bottom: 78 }, { left: 0, top: 371, right: 390, bottom: 844 }])).toEqual({ top: 78, bottom: 473 })
    const desk = { left: 0, top: 57, right: 1440, bottom: 1080 }
    expect(obscuredInsets(desk, [{ left: 0, top: 0, right: 1920, bottom: 57 }, { left: 1440, top: 57, right: 1920, bottom: 1080 }])).toEqual({ top: 0, bottom: 0 })
    expect(obscuredInsets(scene, [null])).toEqual({ top: 0, bottom: 0 })
  })
})
