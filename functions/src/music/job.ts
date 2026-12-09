import { randomUUID } from 'node:crypto'
import { ThemeDocSchema, type ThemeDoc } from '@adventure/shared'
import { MODELS } from '../config/models'
import { db } from '../firebase'
import { liveAdventureOwner, refs } from '../game/store'
import { geminiForOwner, keyProblemOf } from '../gemini/resolve'
import { providerFrom, type GeminiSource } from '../gemini/source'
import { firebaseAssetStore, type AssetFileStore } from '../images/storage'
import { encodeTheme } from './encode'
import { themePaths } from './prompt'

export interface ThemeJobDeps {
  /** M18: production resolves the adventure owner's payer (`geminiForOwner`); tests pass a provider. */
  gemini: GeminiSource
  store: AssetFileStore
  now: () => number
}

export function defaultThemeJobDeps(): ThemeJobDeps {
  return { gemini: geminiForOwner, store: firebaseAssetStore(), now: Date.now }
}

export type ThemeJobResult = 'ready' | 'failed' | 'skipped'

function parseTheme(data: unknown): ThemeDoc | null {
  const parsed = ThemeDocSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/**
 * Generate one `pending` theme of an adventure (M9; M17: `adventures/{adventureId}/themes/{themeId}`).
 * Same discipline as runAssetJob: a transaction claims the doc (pending → generating, token,
 * attempts + 1), so duplicate trigger deliveries are skipped; only the claim holder may complete or
 * fail it, and nothing is made for a deleted adventure. The clip is transcoded to a small mono MP3
 * (encode.ts) and stored, immutable, at `media/{ownerUid}/{adventureId}/themes/{id}.mp3`.
 */
export async function runThemeJob(adventureId: string, themeId: string, deps: ThemeJobDeps = defaultThemeJobDeps()): Promise<ThemeJobResult> {
  const ref = refs.theme(adventureId, themeId)
  const token = randomUUID()
  const claimed = await db().runTransaction(async (tx) => {
    const doc = parseTheme((await tx.get(ref)).data())
    if (!doc || doc.status !== 'pending') return null
    const owner = await liveAdventureOwner(adventureId, tx)
    if (!owner) return null
    const now = deps.now()
    tx.update(ref, { status: 'generating', claim: { token, atMs: now }, attempts: doc.attempts + 1, error: null, updatedAtMs: now })
    return { doc, uid: owner.uid }
  })
  if (!claimed) return 'skipped'

  try {
    const gemini = await providerFrom(deps.gemini, claimed.uid)
    const res = await gemini.generateMusic({ model: MODELS.music, prompt: claimed.doc.prompt, tag: `theme:${themeId.slice(0, 8)}` })
    const audio = await encodeTheme(res.audio, res.mimeType)
    const path = themePaths.file(claimed.uid, adventureId, themeId)
    const url = await deps.store.savePublic(path, audio.data, audio.mimeType)
    const done = await db().runTransaction(async (tx) => {
      const current = parseTheme((await tx.get(ref)).data())
      if (!(await liveAdventureOwner(adventureId, tx))) return null
      if (current?.status !== 'generating' || current.claim?.token !== token) return false
      tx.update(ref, {
        status: 'ready',
        file: { path, url, bytes: audio.data.length, durationMs: audio.durationMs, mimeType: audio.mimeType },
        claim: null,
        error: null,
        updatedAtMs: deps.now(),
      } satisfies Partial<ThemeDoc>)
      return true
    })
    if (done === null) {
      // The save was deleted while the theme was made: leave nothing behind.
      await deps.store.remove(path).catch(() => undefined)
      return 'skipped'
    }
    return done ? 'ready' : 'skipped'
  } catch (err) {
    const keyProblem = keyProblemOf(err)?.problem ?? null
    const message = (keyProblem ? `the player’s own Gemini key: ${keyProblem}` : err instanceof Error ? err.message : String(err)).slice(0, 500)
    console.warn('theme generation failed', themeId, message)
    await db().runTransaction(async (tx) => {
      const current = parseTheme((await tx.get(ref)).data())
      if (current?.status === 'generating' && current.claim?.token === token) tx.update(ref, { status: 'failed', error: message, claim: null, updatedAtMs: deps.now() })
    })
    return 'failed'
  }
}
