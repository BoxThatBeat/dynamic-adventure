import {
  OUTCOME_TITLES,
  backgroundChainAt,
  scenePlacements,
  spriteChainAt,
  type AdventureDoc,
  type AdventureStats,
  type Character,
  type Item,
  type KeyScene,
  type Orientation,
  type Room,
} from '@adventure/shared'
import type { PostcardFormat } from './layout'
import { PRESET_TINTS, type Picture, type PostcardContent, type PostcardScene } from './render'

/**
 * Turns a recap (key scenes + final rooms/characters) into drawable postcard content: picks the
 * ready image for each scene (the background link of that moment, then older links, then the
 * other orientation), loads the pictures CORS-clean, and reports what was missing.
 * No new images are generated and no model is called.
 */

export interface AssetSource {
  /** The first ready asset among candidate ids (newest first): its main image URL. */
  resolve(ids: readonly string[]): Promise<string | null>
  /** Load an image so the canvas stays exportable (CORS); null if it cannot be loaded. */
  load(url: string): Promise<Picture | null>
}

export interface BuildReport {
  scenes: number
  /** Scenes drawn as a painted card because no background picture was ready or loadable. */
  missingBackgrounds: number
  /** Characters left out because their picture was not ready or loadable. */
  missingSprites: number
  /** Scenes shown in their final state because the log was incomplete. */
  approximate: number
  /** Scenes whose background came from the other orientation. */
  otherOrientation: number
}

export interface BuildInput {
  adventure: AdventureDoc
  presetLabel: string
  scenes: readonly KeyScene[]
  stats: AdventureStats
  epilogue: string
  rooms: Readonly<Record<string, Room>>
  characters: Readonly<Record<string, Character>>
  format: PostcardFormat
}

const other = (o: Orientation): Orientation => (o === 'portrait' ? 'landscape' : 'portrait')

function findItem(input: BuildInput, itemId: string): Item | null {
  const pools: (Item | null)[][] = [
    input.adventure.player.hotbar,
    ...Object.values(input.rooms).map((r) => r.groundItems),
    ...Object.values(input.characters).map((c) => c.inventory),
  ]
  for (const pool of pools) for (const it of pool) if (it?.id === itemId) return it
  return null
}

async function picture(source: AssetSource, ids: readonly string[]): Promise<Picture | null> {
  if (!ids.length) return null
  const url = await source.resolve(ids)
  return url ? source.load(url) : null
}

export async function buildPostcardContent(input: BuildInput, source: AssetSource, onProgress?: (done: number, total: number) => void): Promise<{ content: PostcardContent; report: BuildReport }> {
  const report: BuildReport = { scenes: input.scenes.length, missingBackgrounds: 0, missingSprites: 0, approximate: 0, otherOrientation: 0 }
  const want: Orientation = input.format
  const total = input.scenes.length + 1
  let done = 0
  const tick = () => onProgress?.(++done, total)

  const scenes: PostcardScene[] = await Promise.all(
    input.scenes.map(async (scene): Promise<PostcardScene> => {
      const room = scene.roomId ? (input.rooms[scene.roomId] ?? null) : null
      let orientation = want
      let background: Picture | null = null
      if (room) {
        background = await picture(source, backgroundChainAt(room, want, scene.scarIds))
        if (!background) {
          background = await picture(source, backgroundChainAt(room, other(want), scene.scarIds))
          if (background) {
            orientation = other(want)
            report.otherOrientation++
          }
        }
      }
      if (!background) report.missingBackgrounds++
      if (scene.approximate) report.approximate++
      const placements = scenePlacements(room, scene.characters, orientation)
      const sprites = await Promise.all(
        placements.map(async (p) => {
          const c = input.characters[p.id]
          const sc = scene.characters.find((x) => x.id === p.id)!
          const pic = c ? await picture(source, spriteChainAt(c, sc.variant)) : null
          if (!pic) report.missingSprites++
          return { picture: pic, position: p.position, fallen: sc.fallen }
        }),
      )
      const item = scene.itemId ? findItem(input, scene.itemId) : null
      const itemPic = item?.sprite.assetId ? await picture(source, [item.sprite.assetId]) : null
      tick()
      return { kind: scene.kind, caption: scene.caption, detail: scene.detail, art: { background, orientation, sprites, item: itemPic } }
    }),
  )

  const carried = input.adventure.player.hotbar.filter((it): it is Item => !!it?.sprite.assetId)
  const icons = (await Promise.all(carried.map((it) => picture(source, [it.sprite.assetId!])))).filter((p): p is Picture => !!p)
  tick()

  const outcome = input.adventure.ending?.outcome ?? null
  return {
    content: {
      format: input.format,
      title: input.adventure.title,
      presetLabel: input.presetLabel,
      outcome,
      outcomeTitle: outcome ? OUTCOME_TITLES[outcome] : 'The story so far',
      epilogue: input.epilogue,
      scenes,
      stats: input.stats,
      icons,
      tint: PRESET_TINTS[input.adventure.preset] ?? PRESET_TINTS.fantasy!,
    },
    report,
  }
}

/** Plain-language notes under the preview about what had to be left out or approximated. */
export function reportNotes(report: BuildReport): string[] {
  const notes: string[] = []
  if (report.missingBackgrounds) {
    notes.push(
      report.missingBackgrounds === 1
        ? 'One scene has no picture yet, so it is shown as a painted card.'
        : `${report.missingBackgrounds} scenes have no picture yet, so they are shown as painted cards.`,
    )
  }
  if (report.missingSprites) notes.push(`${report.missingSprites === 1 ? 'One character is' : `${report.missingSprites} characters are`} left out because their picture is not ready.`)
  if (report.approximate) notes.push('Part of the story could not be read, so some scenes show the places as they look now rather than at the time.')
  return notes
}
