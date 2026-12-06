import { describe, expect, it } from 'vitest'
import { clipToContainer, coverLayout, rectToScreen, spriteBox, toScreen } from './sceneLayout'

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
    expect(b.height).toBeCloseTo(0.27 * 844)
    expect(b.width).toBeCloseTo(b.height * 0.5)
    expect(b.top + b.height).toBeCloseTo(0.5 * 844)
    expect(b.left + b.width / 2).toBeCloseTo(195)
    expect(b.head).toEqual({ x: b.feet.x, y: b.top })
    const big = spriteBox(coverLayout(1920, 1080, 16 / 9), { x: 0.3, y: 0.9, scale: 1 }, 'landscape', 0.5)
    expect(big.height).toBeCloseTo(0.45 * 1080)
  })
})
