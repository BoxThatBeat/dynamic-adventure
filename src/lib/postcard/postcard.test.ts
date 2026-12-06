import { DEFAULT_SLOTS, type AdventureStats, type KeyScene, type Room } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { adventureDoc } from '../../test/fixtures'
import { buildPostcardContent, reportNotes, type AssetSource } from './build'
import { POSTCARD_SIZE, fitImage, interestBox, postcardLayout, spriteRect, type Rect } from './layout'
import { renderPostcard, statItems, type Picture, type PostcardContent } from './render'
import { postcardFilename } from './share'
import { wrapText } from './text'

const inside = (r: Rect, outer: Rect) => r.x >= outer.x - 0.5 && r.y >= outer.y - 0.5 && r.x + r.w <= outer.x + outer.w + 0.5 && r.y + r.h <= outer.y + outer.h + 0.5
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('postcard layout', () => {
  for (const format of ['portrait', 'landscape'] as const) {
    it(`${format}: every scene count from 1 to 6 gets non-overlapping tiles inside the card, the hero the biggest`, () => {
      const { width, height } = POSTCARD_SIZE[format]
      const card = { x: 0, y: 0, w: width, h: height }
      for (let n = 1; n <= 6; n++) {
        const l = postcardLayout(format, n)
        expect(l.tiles).toHaveLength(n)
        expect(l.tiles.filter((t) => t.hero)).toHaveLength(1)
        expect(l.tiles[n - 1]!.hero).toBe(true) // default hero: the last scene (the ending)
        const area = (t: Rect) => t.w * t.h
        const hero = l.tiles.find((t) => t.hero)!
        for (const t of l.tiles) {
          expect(inside(t, card)).toBe(true)
          expect(t.w).toBeGreaterThan(200)
          expect(t.h).toBeGreaterThan(180)
          expect(area(t)).toBeLessThanOrEqual(area(hero))
          expect(overlaps(t, l.header)).toBe(false)
          expect(overlaps(t, l.footer)).toBe(false)
          expect(l.epilogue !== null && overlaps(t, l.epilogue)).toBe(false)
          expect(l.tiles.filter((u) => u !== t && overlaps(t, u))).toEqual([])
        }
      }
    })
  }

  it('puts the hero where asked and keeps the others in scene order', () => {
    const l = postcardLayout('portrait', 4, 0)
    expect(l.tiles.map((t) => t.hero)).toEqual([true, false, false, false])
    // Others read left to right, top to bottom.
    expect(l.tiles[1]!.y).toBeLessThan(l.tiles[3]!.y)
    expect(l.tiles[1]!.x).toBeLessThan(l.tiles[2]!.x)
    // Odd one out spans the row.
    expect(l.tiles[3]!.w).toBe(l.tiles[0]!.w)
  })

  it('no scenes: no tiles, but header and footer still lay out', () => {
    const l = postcardLayout('landscape', 0)
    expect(l.tiles).toEqual([])
    expect(l.header.w).toBeGreaterThan(0)
  })
})

describe('scene composition maths', () => {
  it('covers the tile when the interest fits, letterboxes (no crop) when it does not', () => {
    const tile = { x: 100, y: 50, w: 480, h: 240 }
    // Landscape picture in a wide tile: cover, no bands.
    const wide = fitImage(1600, 900, tile, { x: 0, y: 0.04, w: 1, h: 0.92 })
    expect(wide.rect.w).toBeGreaterThanOrEqual(tile.w - 1)
    // Portrait picture in a wide tile: its upper band must stay whole, so it shrinks.
    const band = interestBox('portrait', [], 9 / 16)
    const tall = fitImage(900, 1600, tile, band)
    expect(tall.covers).toBe(false)
    expect(tall.rect.y + band.y * tall.rect.h).toBeGreaterThanOrEqual(tile.y - 1)
    expect(tall.rect.y + (band.y + band.h) * tall.rect.h).toBeLessThanOrEqual(tile.y + tile.h + 1)
    expect(tall.rect.x).toBeGreaterThan(tile.x) // centred, bands at the sides
  })

  it('keeps characters in view: their sprite boxes fall inside the tile', () => {
    const tile = { x: 0, y: 0, w: 480, h: 300 }
    const slots = DEFAULT_SLOTS.slice(0, 2).map((s) => ({ position: s.portrait, aspect: 0.5 }))
    const interest = interestBox('portrait', slots, 9 / 16)
    const { rect } = fitImage(900, 1600, tile, interest)
    for (const s of slots) expect(inside(spriteRect(rect, s.position, 'portrait', s.aspect), tile)).toBe(true)
  })

  it('keeps characters above the caption band when a bottom reserve is given', () => {
    const tile = { x: 0, y: 0, w: 480, h: 240 }
    const reserve = 100
    const slots = DEFAULT_SLOTS.slice(0, 2).map((s) => ({ position: s.landscape, aspect: 0.5 }))
    const interest = interestBox('landscape', slots, 16 / 9)
    const { rect } = fitImage(1600, 900, tile, interest, reserve)
    const above = { ...tile, h: tile.h - reserve }
    for (const s of slots) expect(inside(spriteRect(rect, s.position, 'landscape', s.aspect), { ...above, y: above.y - 1, h: above.h + 2 })).toBe(true)
  })

  it('wraps text by measured width, breaks long words, and ellipsises overflow', () => {
    const measure = (s: string) => s.length * 10
    expect(wrapText(measure, 'the quick brown fox jumps', 100, 3)).toEqual(['the quick', 'brown fox', 'jumps'])
    expect(wrapText(measure, 'the quick brown fox jumps over', 100, 2)).toEqual(['the quick', 'brown fox…'])
    expect(wrapText(measure, 'supercalifragilistic', 100, 3)).toEqual(['supercalif', 'ragilistic'])
    expect(wrapText(measure, '   ', 100, 2)).toEqual([])
    for (const line of wrapText(measure, 'a b c d e f g h i j k l m n o p', 50, 2)) expect(measure(line)).toBeLessThanOrEqual(50)
  })

  it('names files and stat tiles plainly', () => {
    expect(postcardFilename('The Lantern of Hollowmere!', 'portrait')).toBe('the-lantern-of-hollowmere-postcard-phone.png')
    expect(statItems({ turns: 1, rooms: 2, characters: 3, fights: 1, crafts: 0, deaths: 1 }).map((s) => `${s.value} ${s.label}`)).toEqual([
      '1 turn',
      '2 places',
      '3 met',
      '1 fight',
      '0 crafts',
      '1 death',
    ])
  })
})

// ---------------------------------------------------------------- rendering with a recording context

interface Call {
  op: string
  args: unknown[]
}

function fakeContext() {
  const calls: Call[] = []
  const state = { font: '10px sans', fillStyle: '' as unknown, strokeStyle: '' as unknown, lineWidth: 1, textAlign: 'left', textBaseline: 'alphabetic', globalAlpha: 1, filter: 'none' }
  const gradient = () => ({ addColorStop: () => {} })
  const rec =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args })
    }
  const ctx = {
    ...state,
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    measureText: (s: string) => ({ width: s.length * (Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 10) * 0.55) }),
    fillText: rec('fillText'),
    drawImage: rec('drawImage'),
    fillRect: rec('fillRect'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    arcTo: rec('arcTo'),
    closePath: rec('closePath'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    clip: rec('clip'),
    save: rec('save'),
    restore: rec('restore'),
    translate: rec('translate'),
    rotate: rec('rotate'),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const pic = (width: number, height: number, name: string): Picture => ({ width, height, name }) as unknown as Picture
const stats: AdventureStats = { turns: 31, rooms: 6, characters: 4, fights: 2, crafts: 1, deaths: 1 }

function content(format: 'portrait' | 'landscape', backgrounds: (Picture | null)[]): PostcardContent {
  return {
    format,
    title: 'The Lantern of Hollowmere',
    presetLabel: 'Fantasy',
    outcome: 'bittersweet',
    outcomeTitle: 'A bittersweet end',
    epilogue: 'The lantern burned again, though not for everyone.',
    scenes: backgrounds.map((bg, i) => ({
      kind: i === backgrounds.length - 1 ? 'ending' : i === 0 ? 'opening' : 'scar',
      caption: `Scene ${i}`,
      detail: i === backgrounds.length - 1 ? 'A long epilogue line that wraps over the hero tile.' : null,
      art: { background: bg, orientation: 'portrait', sprites: [{ picture: pic(300, 600, `sprite-${i}`), position: DEFAULT_SLOTS[0]!.portrait, fallen: i === 1 }], item: null },
    })),
    stats,
    icons: [pic(256, 256, 'icon-a')],
    tint: ['#064e3b', '#451a03'],
  }
}

describe('renderPostcard', () => {
  for (const format of ['portrait', 'landscape'] as const) {
    it(`${format}: draws every picture, a painted card for missing ones, every caption, the stats and the title`, () => {
      const { ctx, calls } = fakeContext()
      const bgs = [pic(900, 1600, 'bg-0'), null, pic(1600, 900, 'bg-2')]
      const layout = renderPostcard(ctx, content(format, bgs))
      const drawn = calls.filter((c) => c.op === 'drawImage').map((c) => (c.args[0] as { name: string }).name)
      expect(drawn).toEqual(expect.arrayContaining(['bg-0', 'bg-2', 'sprite-0', 'sprite-1', 'sprite-2', 'icon-a']))
      expect(drawn).not.toContain(undefined)
      const texts = calls.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]))
      for (const t of ['Scene 0', 'Scene 1', 'Scene 2', 'FANTASY', 'A bittersweet end', '31', 'turns', 'Find Your Own Adventure']) expect(texts.join('|')).toContain(t)
      expect(texts).toContain('✦') // the painted card for the scene without a picture
      expect(texts.join(' ')).toContain('Lantern')
      // Every text sits on the card.
      for (const c of calls.filter((x) => x.op === 'fillText')) {
        const [, x, y] = c.args as [string, number, number]
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(layout.width)
        expect(y).toBeGreaterThan(0)
        expect(y).toBeLessThanOrEqual(layout.height)
      }
    })
  }
})

describe('buildPostcardContent', () => {
  const room = (id: string, portrait: string | null, landscape: string | null): Room =>
    ({
      id,
      name: id,
      slots: DEFAULT_SLOTS.map((s) => ({ id: s.id, characterId: null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
      groundItems: [],
      background: {
        prompt: '',
        scars: [{ id: 'scar-1', description: 'burnt', editPrompt: '', drawn: true, createdTurn: 3 }],
        variants: {
          portrait: portrait ? { assetId: portrait, scars: [{ scarId: 'scar-1', assetId: `${portrait}-scarred` }] } : null,
          landscape: landscape ? { assetId: landscape, scars: [] } : null,
        },
      },
    }) as unknown as Room
  const scene = (over: Partial<KeyScene>): KeyScene => ({
    kind: 'opening',
    n: 0,
    storyTurn: 0,
    eventIndex: 0,
    roomId: 'room-a',
    scarIds: [],
    characters: [],
    itemId: null,
    caption: 'c',
    detail: null,
    approximate: false,
    ...over,
  })

  it('uses the background link of that moment, falls back to the other orientation, and reports gaps', async () => {
    const ready = new Set(['bg-a', 'bg-a-scarred', 'bg-b-wide'])
    const resolved: string[][] = []
    const source: AssetSource = {
      resolve: async (ids) => {
        resolved.push([...ids])
        return ids.find((id) => ready.has(id)) ?? null
      },
      load: async (url) => pic(900, 1600, url),
    }
    const { content: c, report } = await buildPostcardContent(
      {
        adventure: adventureDoc({ status: 'ended', ending: { outcome: 'victory', summary: 's', turn: 30 } }),
        presetLabel: 'Fantasy',
        scenes: [
          scene({ kind: 'opening' }),
          scene({ kind: 'scar', n: 3, scarIds: ['scar-1'] }),
          scene({ kind: 'act', n: 5, roomId: 'room-b' }),
          scene({ kind: 'ending', n: 9, roomId: 'room-c', approximate: true }),
        ],
        stats,
        epilogue: 'e',
        rooms: { 'room-a': room('room-a', 'bg-a', null), 'room-b': room('room-b', null, 'bg-b-wide'), 'room-c': room('room-c', 'bg-c', null) },
        characters: {},
        format: 'portrait',
      },
      source,
    )
    expect(c.scenes.map((s) => (s.art.background as unknown as { name: string } | null)?.name ?? null)).toEqual(['bg-a', 'bg-a-scarred', 'bg-b-wide', null])
    expect(c.scenes[2]!.art.orientation).toBe('landscape')
    expect(resolved).toContainEqual(['bg-a-scarred', 'bg-a'])
    expect(report).toMatchObject({ scenes: 4, missingBackgrounds: 1, otherOrientation: 1, approximate: 1, missingSprites: 0 })
    expect(c.outcomeTitle).toBe('Victory')
    expect(reportNotes(report)).toEqual([expect.stringContaining('One scene has no picture yet'), expect.stringContaining('as they look now')])
    expect(reportNotes({ scenes: 2, missingBackgrounds: 0, missingSprites: 0, approximate: 0, otherOrientation: 0 })).toEqual([])
  })
})
