import { describe, expect, it } from 'vitest'
import { BUBBLE_GAP, BUBBLE_MARGIN, LONG_LINE_CHARS, bubbleWidth, maxOpenBubbles, openLines, placeBubbles } from './bubbleLayout'
import type { SpeechLine } from './dialogue'

// Phone: 390×844 scene, header covers 78 px, story sheet covers the lower 473 px.
const PHONE = { width: 390, height: 844, top: 78, bottom: 473 }
const DESKTOP = { width: 1440, height: 1023, top: 0, bottom: 0 }

describe('speech bubble placement', () => {
  it('sits above the head with the tail pointing at it', () => {
    const [b] = placeBubbles([{ id: 'a', anchor: { x: 700, y: 520 }, width: 340, height: 94 }], DESKTOP)
    expect(b).toMatchObject({ left: 530, top: 520 - BUBBLE_GAP - 94, width: 340, tailX: 170 })
  })

  it('stays inside the screen near the edges; the tail still points at the speaker', () => {
    const [left] = placeBubbles([{ id: 'a', anchor: { x: 20, y: 300 }, width: 300, height: 94 }], PHONE)
    expect(left!.left).toBe(BUBBLE_MARGIN)
    expect(left!.tailX).toBe(16) // clamped to the bubble's rounded corner
    const [right] = placeBubbles([{ id: 'b', anchor: { x: 385, y: 300 }, width: 300, height: 94 }], PHONE)
    expect(right!.left + right!.width).toBe(390 - BUBBLE_MARGIN)
    expect(right!.tailX).toBe(300 - 16)
  })

  it('never goes under the phone header or the story sheet; covers the head (no tail) when it must', () => {
    const [b] = placeBubbles([{ id: 'a', anchor: { x: 195, y: 150 }, width: 300, height: 114 }], PHONE)
    expect(b!.top).toBe(PHONE.top + BUBBLE_MARGIN)
    expect(b!.tailX).toBeNull()
    const [tall] = placeBubbles([{ id: 'a', anchor: { x: 195, y: 360 }, width: 300, height: 200 }], PHONE)
    expect(tall!.top + tall!.height).toBeLessThanOrEqual(PHONE.height - PHONE.bottom - BUBBLE_MARGIN)
    expect(tall!.top).toBeGreaterThanOrEqual(PHONE.top)
  })

  it('hangs below the face, tail up, when a tall sprite leaves no room above the head (M10)', () => {
    // Phone, taller sprites: head at 102 px, just under the header (78 px): no room above.
    const head = { x: 91, y: 102 }
    const chin = { x: 91, y: 166 }
    const [b] = placeBubbles([{ id: 'a', anchor: head, below: chin, width: 183, height: 94 }], PHONE)
    expect(b!.tailEdge).toBe('top')
    expect(b!.top).toBe(chin.y + BUBBLE_GAP)
    expect(b!.tailX).not.toBeNull()
    expect(b!.top + b!.height).toBeLessThanOrEqual(PHONE.height - PHONE.bottom - BUBBLE_MARGIN)
    // Room above (desktop): it stays above the head with the tail down, even with a fallback given.
    const [up] = placeBubbles([{ id: 'a', anchor: { x: 700, y: 360 }, below: { x: 700, y: 480 }, width: 340, height: 94 }], DESKTOP)
    expect(up).toMatchObject({ tailEdge: 'bottom', top: 360 - BUBBLE_GAP - 94 })
    // Neither above nor below fits (short visible band): it covers the head as before.
    const [cover] = placeBubbles([{ id: 'a', anchor: head, below: chin, width: 183, height: 300 }], PHONE)
    expect(cover!.tailEdge).toBe('bottom')
    expect(cover!.tailX).toBeNull()
  })

  it('pushes two speakers apart side by side on a 390 px phone', () => {
    const w = bubbleWidth(2, 390)
    expect(w).toBe(183)
    const [a, b] = placeBubbles(
      [
        { id: 'a', anchor: { x: 91, y: 194 }, width: w, height: 94 },
        { id: 'b', anchor: { x: 299, y: 194 }, width: w, height: 94 },
      ],
      PHONE,
    )
    expect(a!.left + a!.width).toBeLessThanOrEqual(b!.left)
    expect(a!.left).toBeGreaterThanOrEqual(BUBBLE_MARGIN)
    expect(b!.left + b!.width).toBeLessThanOrEqual(390 - BUBBLE_MARGIN)
    expect(a!.tailX).not.toBeNull()
    expect(b!.tailX).not.toBeNull()
  })

  it('pushes close speakers apart and stacks when the row is too full', () => {
    const [a, b] = placeBubbles(
      [
        { id: 'a', anchor: { x: 600, y: 500 }, width: 340, height: 90 },
        { id: 'b', anchor: { x: 640, y: 500 }, width: 340, height: 90 },
      ],
      DESKTOP,
    )
    expect(a!.left + a!.width <= b!.left || b!.left + b!.width <= a!.left).toBe(true)
    // Three full-width bubbles on a phone cannot sit side by side: they stack without overlapping.
    const wide = placeBubbles(
      ['a', 'b', 'c'].map((id, i) => ({ id, anchor: { x: 100 + i * 90, y: 360 }, width: 374, height: 60 })),
      { ...PHONE, bottom: 0 },
    )
    for (let i = 0; i < wide.length; i++)
      for (let j = 0; j < i; j++) {
        const [p, q] = [wide[i]!, wide[j]!]
        expect(p.top >= q.top + q.height || q.top >= p.top + p.height).toBe(true)
      }
  })

  it('sizes bubbles for the number open and the screen', () => {
    expect(bubbleWidth(1, 390)).toBe(300)
    expect(bubbleWidth(3, 390)).toBe(150)
    expect(bubbleWidth(1, 1440)).toBe(340)
    expect(bubbleWidth(1, 200)).toBe(200 - 2 * BUBBLE_MARGIN)
    // M14: three open bubbles on phones too (three characters speaking all show their words).
    expect(maxOpenBubbles(390)).toBe(3)
    expect(maxOpenBubbles(1440)).toBe(3)
  })

  it('M14: a single long line gets a wider bubble (the scene width on a phone), so it stays short', () => {
    expect(bubbleWidth(1, 390, LONG_LINE_CHARS)).toBe(300)
    expect(bubbleWidth(1, 390, LONG_LINE_CHARS + 1)).toBe(390 - 2 * BUBBLE_MARGIN)
    expect(bubbleWidth(1, 1440, 400)).toBe(440)
    // Several bubbles keep their shares.
    expect(bubbleWidth(2, 390, 400)).toBe(bubbleWidth(2, 390))
  })

  it('M14: a tall (long-line) bubble grows upward from the head while it fits, then hangs below the face', () => {
    // Desktop: room above the head for a tall bubble: it sits above, its bottom just over the head.
    const [up] = placeBubbles([{ id: 'a', anchor: { x: 700, y: 600 }, below: { x: 700, y: 720 }, width: 440, height: 300 }], DESKTOP)
    expect(up!.top + up!.height).toBe(600 - BUBBLE_GAP)
    expect(up!.tailEdge).toBe('bottom')
    const [taller] = placeBubbles([{ id: 'a', anchor: { x: 700, y: 600 }, below: { x: 700, y: 720 }, width: 440, height: 400 }], DESKTOP)
    expect(taller!.top + taller!.height).toBe(600 - BUBBLE_GAP) // the bottom stays put; it rose
    expect(taller!.top).toBeLessThan(up!.top)
  })

  it('opens the latest lines or the one the player picked', () => {
    const lines = ['a', 'b', 'c'].map((k) => ({ key: k }) as SpeechLine)
    expect([...openLines(lines, 2, null)]).toEqual(['b', 'c'])
    expect([...openLines(lines, 2, 'a')].sort()).toEqual(['a', 'c'])
    expect([...openLines(lines, 2, 'gone')]).toEqual(['b', 'c'])
    expect([...openLines(lines, 3, null)]).toEqual(['a', 'b', 'c'])
  })
})
