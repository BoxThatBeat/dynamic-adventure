import { z } from 'zod'
import { AdventureSchema, type Preset } from './game/state'

/**
 * What is actually stored at `adventures/{id}`: the engine's `Adventure` plus a few fields
 * only the Functions layer manages (the engine never sees them; `AdventureSchema.parse`
 * strips them before a turn and the server adds them back on write).
 */

/** Set while a story turn or direct action is being processed; blocks concurrent turns. */
export const TurnLockSchema = z.object({
  token: z.string().min(1),
  kind: z.enum(['turn', 'action']),
  /** The player's input being processed (so a crash never loses it silently). */
  input: z.string().max(2000),
  startedAtMs: z.number(),
})
export type TurnLock = z.infer<typeof TurnLockSchema>

/** Last failed story turn; cleared by the next successful one. The UI offers a retry. */
export const TurnErrorSchema = z.object({
  message: z.string().max(500),
  input: z.string().max(2000),
  atMs: z.number(),
})
export type TurnError = z.infer<typeof TurnErrorSchema>

export const AdventureDocSchema = AdventureSchema.extend({
  /** Number of `turns/{n}` log entries written so far (the next entry gets n = logSeq). */
  logSeq: z.int().min(0),
  lock: TurnLockSchema.nullable(),
  lastError: TurnErrorSchema.nullable(),
  /**
   * Asset id of the current room's background as last shown (landscape preferred, else
   * portrait); the saves screen shows its thumbnail. Written with every save (M3); null on
   * saves from before M3 until their next step.
   */
  thumbnailAssetId: z.string().nullable().default(null),
  /**
   * M17: set when the owner asked to delete this save; deletion is then finished (media,
   * subcollections, Storage files, the doc itself) by deleteAdventure, which is safe to repeat.
   * Every callable treats a marked save as gone.
   */
  deletingAtMs: z.number().nullable().default(null),
})
export type AdventureDoc = z.infer<typeof AdventureDocSchema>

/** Presets offered on the new-game screen. Art-style and tone prompts live server-side. */
export const PRESET_INFO: Record<Preset, { label: string; blurb: string }> = {
  fantasy: { label: 'Fantasy', blurb: 'Swords, sorcery, ruined keeps and bargains with strange folk.' },
  scifi: { label: 'Sci-fi', blurb: 'Derelict stations, rogue AIs and frontier worlds among the stars.' },
  noir: { label: 'Noir', blurb: 'Rain-slick streets, crooked deals and a case nobody wants solved.' },
  horror: { label: 'Horror-lite', blurb: 'Creaking houses and things in the dark. Spooky, not gory.' },
}
