import { z } from 'zod'
import { AdventureIdSchema } from './api'
import { PLAYER_ID, type TurnRecord } from './game'

/**
 * Character speech of one log entry and the voice (TTS) contract (M8).
 *
 * The client shows one speech bubble per character per entry (several `speak` calls by the same
 * character in a turn are joined with a space); the `speakLine` callable reads exactly that
 * joined text aloud, so the two must agree: both use `spokenLines`.
 */

export interface SpokenLine {
  characterId: string
  name: string
  text: string
  emotion: string | null
  toneHint: string
  /** Addressed character's name, or null when spoken to the player. */
  toName: string | null
}

/** Speech of one log entry, one line per character, in speaking order. */
export function spokenLines(turn: Pick<TurnRecord, 'events'>): SpokenLine[] {
  const byId = new Map<string, SpokenLine>()
  for (const e of turn.events) {
    if (e.type !== 'character_spoke') continue
    const existing = byId.get(e.characterId)
    const toName = e.to && e.to !== PLAYER_ID ? e.toName : null
    if (existing) {
      existing.text = `${existing.text} ${e.line}`
      existing.emotion = e.emotion ?? existing.emotion
      existing.toName = existing.toName ?? toName
    } else {
      byId.set(e.characterId, { characterId: e.characterId, name: e.name, text: e.line, emotion: e.emotion, toneHint: e.toneHint, toName })
    }
  }
  return [...byId.values()]
}

/**
 * Ask for a voice clip of something already in the log: a character's line in entry `n`
 * (`kind: 'line'` + `characterId`) or that entry's narration (`kind: 'narration'`). The server
 * reads the text from the stored log, never from the request, so the callable cannot be used to
 * synthesise arbitrary text.
 */
export const SpeakLineRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('line'), adventureId: AdventureIdSchema, n: z.int().min(0).max(100_000), characterId: z.string().min(1).max(80) }).strict(),
  z.object({ kind: z.literal('narration'), adventureId: AdventureIdSchema, n: z.int().min(0).max(100_000) }).strict(),
])
export type SpeakLineRequest = z.infer<typeof SpeakLineRequestSchema>

export const SpeakLineResponseSchema = z.object({
  /**
   * ready: `url` plays the clip (MP3, cached globally: a repeated line is never paid twice);
   * daily_limit: the player's voice allowance for today is used up (`resetsAtMs`);
   * unavailable: the voice model failed or there is nothing to read; the game goes on silently.
   */
  status: z.enum(['ready', 'daily_limit', 'unavailable']),
  url: z.string().nullable(),
  /** True when the clip came from the cache (no model call). */
  cached: z.boolean(),
  /** Next daily reset (midnight UTC) for daily_limit. */
  resetsAtMs: z.number().nullable(),
})
export type SpeakLineResponse = z.infer<typeof SpeakLineResponseSchema>
