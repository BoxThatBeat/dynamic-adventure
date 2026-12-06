import type { AdventureStats, EndingOutcome, KeySceneKind, Orientation, SlotPosition } from '@adventure/shared'
import { NOMINAL_ASPECT, fitImage, interestBox, postcardLayout, spriteRect, type PostcardFormat, type PostcardLayout, type Rect } from './layout'
import { wrapText } from './text'

/**
 * Draws a postcard on a 2D canvas context (M7). Everything it needs is already loaded (see
 * build.ts), so drawing is synchronous and deterministic. Missing pictures are painted as tinted
 * cards with their caption, never left empty.
 */

/** Anything drawImage accepts that knows its size (ImageBitmap, HTMLImageElement, a canvas). */
export type Picture = CanvasImageSource & { width: number; height: number }

export interface TileArt {
  background: Picture | null
  /** Orientation the background was painted for (decides sprite size and the default focus). */
  orientation: Orientation
  sprites: { picture: Picture | null; position: SlotPosition; fallen: boolean }[]
  item: Picture | null
}

export interface PostcardScene {
  kind: KeySceneKind
  caption: string
  detail: string | null
  art: TileArt
}

export interface PostcardContent {
  format: PostcardFormat
  title: string
  presetLabel: string
  outcome: EndingOutcome | null
  outcomeTitle: string
  epilogue: string
  scenes: PostcardScene[]
  stats: AdventureStats
  /** Items carried at the end (icons). */
  icons: Picture[]
  /** Two colours for the card background (preset tint). */
  tint: [string, string]
}

export const SERIF = 'Georgia, "DejaVu Serif", "Times New Roman", serif'
export const SANS = 'system-ui, -apple-system, "Segoe UI", "DejaVu Sans", Roboto, sans-serif'

export const PRESET_TINTS: Record<string, [string, string]> = {
  fantasy: ['#064e3b', '#451a03'],
  scifi: ['#083344', '#431407'],
  noir: ['#1e293b', '#18181b'],
  horror: ['#2e1065', '#1c1917'],
}

export const OUTCOME_COLOURS: Record<EndingOutcome, string> = {
  victory: '#f59e0b',
  bittersweet: '#a78bfa',
  tragedy: '#60a5fa',
  defeat: '#ef4444',
}

const KIND_LABEL: Record<KeySceneKind, string> = {
  opening: 'The beginning',
  act: 'A new act',
  boss: 'The final foe',
  victory: 'A fight won',
  peace: 'Peace made',
  death: 'A fall',
  scar: 'Changed forever',
  look: 'A new look',
  craft: 'Crafted',
  meeting: 'A meeting',
  ending: 'The end',
}

/** Stat tiles in display order. */
export function statItems(stats: AdventureStats): { value: number; label: string }[] {
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
  return [
    { value: stats.turns, label: plural(stats.turns, 'turn', 'turns') },
    { value: stats.rooms, label: plural(stats.rooms, 'place', 'places') },
    { value: stats.characters, label: 'met' },
    { value: stats.fights, label: plural(stats.fights, 'fight', 'fights') },
    { value: stats.crafts, label: plural(stats.crafts, 'craft', 'crafts') },
    { value: stats.deaths, label: plural(stats.deaths, 'death', 'deaths') },
  ]
}

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, radius: number): void {
  const rad = Math.min(radius, r.w / 2, r.h / 2)
  ctx.beginPath()
  ctx.moveTo(r.x + rad, r.y)
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad)
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad)
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad)
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad)
  ctx.closePath()
}

function canFilter(ctx: CanvasRenderingContext2D): boolean {
  return typeof ctx.filter === 'string'
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, font: string, colour: string, align: CanvasTextAlign = 'left'): void {
  ctx.font = font
  ctx.fillStyle = colour
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(value, x, y)
}

function wrapped(ctx: CanvasRenderingContext2D, value: string, r: Rect, font: string, lineHeight: number, colour: string, maxLines = Infinity): number {
  ctx.font = font
  const lines = wrapText((s) => ctx.measureText(s).width, value, r.w, Math.min(maxLines, Math.max(1, Math.floor(r.h / lineHeight))))
  lines.forEach((line, i) => text(ctx, line, r.x, r.y + lineHeight * (i + 0.8), font, colour))
  return lines.length * lineHeight
}

export function renderPostcard(ctx: CanvasRenderingContext2D, content: PostcardContent): PostcardLayout {
  const ending = content.scenes.findIndex((s) => s.kind === 'ending')
  const heroIndex = ending >= 0 ? ending : Math.max(0, content.scenes.length - 1)
  const layout = postcardLayout(content.format, content.scenes.length, heroIndex)
  const { width, height } = layout
  const accent = content.outcome ? OUTCOME_COLOURS[content.outcome] : '#f59e0b'

  // Card background: the preset's tint fading to near black, with a faint frame.
  const bg = ctx.createLinearGradient(0, 0, width * 0.3, height)
  bg.addColorStop(0, content.tint[0])
  bg.addColorStop(0.55, '#0b1120')
  bg.addColorStop(1, content.tint[1])
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 3
  roundRect(ctx, { x: 18, y: 18, w: width - 36, h: height - 36 }, 28)
  ctx.stroke()

  drawHeader(ctx, layout, content, accent)
  content.scenes.forEach((scene, i) => drawTile(ctx, layout.tiles[i]!, scene, content.tint, accent, !layout.epilogue))
  if (layout.epilogue && content.epilogue) {
    const r = layout.epilogue
    ctx.fillStyle = accent
    ctx.fillRect(r.x, r.y + 6, 4, Math.min(r.h - 12, 60))
    wrapped(ctx, content.epilogue, { x: r.x + 22, y: r.y, w: r.w - 22, h: r.h }, `italic 30px ${SERIF}`, 44, '#e2e8f0')
  }
  drawFooter(ctx, layout, content)
  return layout
}

function drawHeader(ctx: CanvasRenderingContext2D, layout: PostcardLayout, content: PostcardContent, accent: string): void {
  const h = layout.header
  text(ctx, content.presetLabel.toUpperCase(), h.x, h.y + 30, `600 26px ${SANS}`, 'rgba(226,232,240,0.75)')
  const titleFont = `700 ${layout.format === 'portrait' ? 72 : 64}px ${SERIF}`
  const titleLine = layout.format === 'portrait' ? 80 : 74
  // The title gets what the header leaves after the preset line and the pill (two lines here).
  const used = wrapped(ctx, content.title, { x: h.x, y: h.y + 46, w: h.w, h: h.h - 46 - 26 - 52 }, titleFont, titleLine, '#f8fafc')
  // Outcome ribbon.
  ctx.font = `700 30px ${SANS}`
  const label = content.outcomeTitle
  const pillW = ctx.measureText(label).width + 44
  const pill = { x: h.x, y: Math.min(h.y + h.h - 52, h.y + 46 + used + 22), w: pillW, h: 52 }
  ctx.fillStyle = accent
  roundRect(ctx, pill, 26)
  ctx.fill()
  text(ctx, label, pill.x + 22, pill.y + 36, `700 30px ${SANS}`, '#0f172a')
}

function drawFooter(ctx: CanvasRenderingContext2D, layout: PostcardLayout, content: PostcardContent): void {
  const f = layout.footer
  const items = statItems(content.stats)
  const cols = layout.format === 'portrait' ? 6 : 3
  const rows = Math.ceil(items.length / cols)
  const cellW = f.w / cols
  const cellH = layout.format === 'portrait' ? 96 : 78
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(f.x, f.y)
  ctx.lineTo(f.x + f.w, f.y)
  ctx.stroke()
  items.forEach((it, i) => {
    const cx = f.x + (i % cols) * cellW + cellW / 2
    const cy = f.y + 14 + Math.floor(i / cols) * cellH
    text(ctx, String(it.value), cx, cy + 46, `700 46px ${SERIF}`, '#f8fafc', 'center')
    text(ctx, it.label, cx, cy + 76, `500 24px ${SANS}`, 'rgba(203,213,225,0.85)', 'center')
  })
  const rowY = f.y + 14 + rows * cellH + 18
  const icon = 56
  const shown = content.icons.slice(0, layout.format === 'portrait' ? 8 : 6)
  shown.forEach((pic, i) => {
    const r = { x: f.x + i * (icon + 12), y: rowY, w: icon, h: icon }
    ctx.fillStyle = 'rgba(15,23,42,0.7)'
    roundRect(ctx, r, 12)
    ctx.fill()
    drawContained(ctx, pic, { x: r.x + 6, y: r.y + 6, w: icon - 12, h: icon - 12 })
  })
  text(ctx, 'Find Your Own Adventure', f.x + f.w, f.y + f.h - 8, `italic 26px ${SERIF}`, 'rgba(226,232,240,0.7)', 'right')
}

/** Draw `pic` inside `r`, keeping its aspect (centred). */
function drawContained(ctx: CanvasRenderingContext2D, pic: Picture, r: Rect): void {
  const scale = Math.min(r.w / pic.width, r.h / pic.height)
  const w = pic.width * scale
  const h = pic.height * scale
  ctx.drawImage(pic, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h)
}

/** `withDetail`: the hero shows the scene's detail (off when an epilogue panel already says it). */
function drawTile(ctx: CanvasRenderingContext2D, tile: Rect & { hero: boolean }, scene: PostcardScene, tint: [string, string], accent: string, withDetail: boolean): void {
  const art = scene.art
  const radius = tile.hero ? 26 : 20
  ctx.save()
  roundRect(ctx, tile, radius)
  ctx.clip()

  // Base: the tint as a painted card (shown alone when there is no background picture).
  const g = ctx.createLinearGradient(tile.x, tile.y, tile.x + tile.w, tile.y + tile.h)
  g.addColorStop(0, tint[0])
  g.addColorStop(1, tint[1])
  ctx.fillStyle = g
  ctx.fillRect(tile.x, tile.y, tile.w, tile.h)

  const aspect = art.background ? art.background.width / art.background.height : NOMINAL_ASPECT[art.orientation]
  const sprites = art.sprites.map((s) => ({ ...s, aspect: s.picture ? s.picture.width / s.picture.height : 0.5 }))
  const interest = interestBox(art.orientation, sprites.filter((s) => s.picture), aspect)
  // The caption band is measured first: the scene is composed in the part of the tile above it.
  const small = !tile.hero && tile.h < 320
  const captionFont = tile.hero ? 40 : small || tile.w < 360 ? 26 : 30
  const labelFont = tile.hero ? 24 : 20
  const pad = tile.hero ? 28 : small ? 14 : 18
  const detail = withDetail && tile.hero && scene.detail ? scene.detail : null
  ctx.font = `700 ${captionFont}px ${SERIF}`
  const captionLines = wrapText((s) => ctx.measureText(s).width, scene.caption, tile.w - pad * 2, 2)
  ctx.font = `400 ${Math.round(captionFont * 0.62)}px ${SANS}`
  const detailLines = detail ? wrapText((s) => ctx.measureText(s).width, detail, tile.w - pad * 2, 3) : []
  const bandH = pad * 2 + labelFont + 8 + captionLines.length * captionFont * 1.18 + detailLines.length * captionFont * 0.62 * 1.4 + (detailLines.length ? 8 : 0)

  const virtualH = 1000
  const { rect: image, covers } = fitImage(aspect * virtualH, virtualH, tile, interest, sprites.some((s) => s.picture) ? bandH * 0.85 : bandH * 0.5)

  if (art.background) {
    if (!covers) {
      // Fill the bands with a blurred, darkened copy (cover-fitted) so no tile edge is empty.
      const scale = Math.max(tile.w / art.background.width, tile.h / art.background.height)
      const cw = art.background.width * scale
      const chh = art.background.height * scale
      ctx.save()
      if (canFilter(ctx)) ctx.filter = 'blur(18px) brightness(0.55)'
      ctx.drawImage(art.background, tile.x + (tile.w - cw) / 2, tile.y + (tile.h - chh) / 2, cw, chh)
      ctx.restore()
      if (!canFilter(ctx)) {
        ctx.fillStyle = 'rgba(2,6,23,0.55)'
        ctx.fillRect(tile.x, tile.y, tile.w, tile.h)
      }
    }
    ctx.drawImage(art.background, image.x, image.y, image.w, image.h)
  } else {
    // No picture: a soft vignette and the scene's glyph so the tile still reads as a scene.
    const v = ctx.createRadialGradient(tile.x + tile.w / 2, tile.y + tile.h * 0.4, 10, tile.x + tile.w / 2, tile.y + tile.h / 2, Math.max(tile.w, tile.h) * 0.7)
    v.addColorStop(0, 'rgba(255,255,255,0.10)')
    v.addColorStop(1, 'rgba(0,0,0,0.45)')
    ctx.fillStyle = v
    ctx.fillRect(tile.x, tile.y, tile.w, tile.h)
    const glyphSize = Math.round(Math.min(tile.w, tile.h) * 0.32)
    text(ctx, '✦', tile.x + tile.w / 2, tile.y + tile.h * 0.42 + glyphSize / 3, `${glyphSize}px ${SERIF}`, 'rgba(255,255,255,0.22)', 'center')
  }

  for (const s of sprites) {
    if (!s.picture) continue
    const r = spriteRect(image, s.position, art.orientation, s.aspect)
    ctx.save()
    if (s.fallen) {
      // Same treatment as the game's fallen characters: tipped over, grey and dim.
      ctx.translate(r.x + r.w / 2, r.y + r.h)
      ctx.rotate((-14 * Math.PI) / 180)
      ctx.translate(-(r.x + r.w / 2), -(r.y + r.h))
      ctx.globalAlpha = 0.7
      if (canFilter(ctx)) ctx.filter = 'grayscale(1) brightness(0.55)'
      ctx.drawImage(s.picture, r.x, r.y + r.h * 0.17, r.w, r.h * 0.88)
    } else {
      ctx.drawImage(s.picture, r.x, r.y, r.w, r.h)
    }
    ctx.restore()
  }

  // Caption band.
  const shade = ctx.createLinearGradient(0, tile.y + tile.h - bandH - 60, 0, tile.y + tile.h)
  shade.addColorStop(0, 'rgba(2,6,23,0)')
  shade.addColorStop(0.35, 'rgba(2,6,23,0.72)')
  shade.addColorStop(1, 'rgba(2,6,23,0.92)')
  ctx.fillStyle = shade
  ctx.fillRect(tile.x, tile.y + tile.h - bandH - 60, tile.w, bandH + 60)
  let y = tile.y + tile.h - bandH + pad + labelFont
  text(ctx, KIND_LABEL[scene.kind].toUpperCase(), tile.x + pad, y, `700 ${labelFont}px ${SANS}`, accent)
  y += 8
  captionLines.forEach((line) => {
    y += captionFont * 1.18
    text(ctx, line, tile.x + pad, y - captionFont * 0.22, `700 ${captionFont}px ${SERIF}`, '#f8fafc')
  })
  if (detailLines.length) y += 8
  detailLines.forEach((line) => {
    y += captionFont * 0.62 * 1.4
    text(ctx, line, tile.x + pad, y - captionFont * 0.2, `400 ${Math.round(captionFont * 0.62)}px ${SANS}`, 'rgba(226,232,240,0.9)')
  })

  if (art.item) {
    const size = tile.hero ? 96 : 72
    const r = { x: tile.x + tile.w - size - 14, y: tile.y + 14, w: size, h: size }
    ctx.fillStyle = 'rgba(15,23,42,0.75)'
    roundRect(ctx, r, size / 2)
    ctx.fill()
    drawContained(ctx, art.item, { x: r.x + 10, y: r.y + 10, w: size - 20, h: size - 20 })
  }
  ctx.restore()

  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  ctx.lineWidth = 2
  roundRect(ctx, tile, radius)
  ctx.stroke()
}
