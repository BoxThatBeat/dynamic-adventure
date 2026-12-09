import {
  CharacterSchema,
  SpeakLineRequestSchema,
  TurnRecordSchema,
  isTtsVoice,
  normaliseSettings,
  pickVoice,
  spokenLines,
  type Character,
  type SpeakLineResponse,
} from '@adventure/shared'
import { TTS_CALLABLE_TIMEOUT_SECONDS } from '../config/limits'
import { NARRATOR_VOICES } from '../config/models'
import { enforceRateLimit, ownedAdventure, readsLegacyMedia, refs } from '../game/store'
import { MODEL_SECRETS, geminiForPlayer } from '../gemini/resolve'
import { defaultClipDeps, synthesiseClip, type ClipSpec } from '../tts/clip'
import { toHttpsError } from './errors'
import { playerCallable } from './player'
import { parseInput } from './util'

const unavailable: SpeakLineResponse = { status: 'unavailable', url: null, cached: false, resetsAtMs: null }

/** The voice a character speaks with: stored at spawn (M8), else chosen the same way now (older saves). */
export function characterVoice(c: Pick<Character, 'name' | 'description' | 'voice' | 'attributes' | 'sprite'> | null, name: string): string {
  if (c && isTtsVoice(c.voice.ttsVoice)) return c.voice.ttsVoice
  return pickVoice(
    c ? { name: c.name, description: c.description, voiceStyle: c.voice.style, personality: c.attributes.personality, species: c.attributes.species, spritePrompt: c.sprite.prompt } : { name },
  )
}

/**
 * Voice clip for something already in the player's log (M8): a character's speech-bubble line
 * or an entry's narration. The text comes from the stored turn record, never from the request,
 * so this cannot be used as a free text-to-speech service. Requires the matching voice setting
 * to be on (settings may switch generation off, never on beyond the caps). Never throws for
 * model trouble or the daily voice cap: those come back as a status and the game goes on
 * silently.
 */
export const speakLine = playerCallable<SpeakLineResponse>({ secrets: MODEL_SECRETS, timeoutSeconds: TTS_CALLABLE_TIMEOUT_SECONDS }, async (request, uid, player) => {
  const input = parseInput(SpeakLineRequestSchema, request.data)
  await enforceRateLimit(uid, 'tts')
  try {
    const [advSnap, settingsSnap, turnSnap] = await Promise.all([
      refs.adventure(input.adventureId).get(),
      refs.settings(uid).get(),
      refs.turns(input.adventureId).doc(String(input.n)).get(),
    ])
    const adventure = ownedAdventure(advSnap, uid)
    const settings = normaliseSettings(settingsSnap.data())
    if (input.kind === 'line' ? !settings.voice.characters : !settings.voice.narration) return unavailable
    const turn = TurnRecordSchema.safeParse(turnSnap.data())
    if (!turn.success) return unavailable

    let spec: ClipSpec
    if (input.kind === 'line') {
      const line = spokenLines(turn.data).find((l) => l.characterId === input.characterId)
      if (!line) return unavailable
      const charSnap = await refs.characters(input.adventureId).doc(line.characterId).get()
      const parsed = CharacterSchema.safeParse(charSnap.data())
      const character = parsed.success ? parsed.data : null
      spec = {
        text: line.text,
        voice: characterVoice(character, line.name),
        style: [character?.voice.style, line.emotion].filter(Boolean).join(', '),
      }
    } else {
      const narrator = NARRATOR_VOICES[adventure.preset]
      spec = { text: turn.data.narration, voice: narrator.voice, style: narrator.style }
    }

    const result = await synthesiseClip({ uid, adventureId: input.adventureId, legacy: readsLegacyMedia(adventure) }, spec, { ...defaultClipDeps(), gemini: () => geminiForPlayer(player) })
    if (result.status === 'ready') return { status: 'ready', url: result.url, cached: result.cached, resetsAtMs: null }
    if (result.status === 'daily_limit') return { status: 'daily_limit', url: null, cached: false, resetsAtMs: result.resetsAtMs }
    return unavailable
  } catch (err) {
    throw toHttpsError(err)
  }
})
