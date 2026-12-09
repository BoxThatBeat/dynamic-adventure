import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MAX_TTS_CHARS, TTS_CHARS_PER_UNIT, TTS_CLAIM_TTL_MS, TTS_PIPELINE_VERSION, TTS_WAIT_MS } from '../config/limits'
import { MODELS } from '../config/models'
import { db } from '../firebase'
import { storagePaths } from '@adventure/shared'
import { legacyRefs, liveAdventureOwner, nextUtcMidnight, refs } from '../game/store'
import { allocateTts, refundTts } from '../game/quota'
import { geminiForOwner, keyProblemOf } from '../gemini/resolve'
import { providerFrom, type GeminiSource } from '../gemini/source'
import { sha256 } from '../gemini/media'
import { firebaseAssetStore, type AssetFileStore } from '../images/storage'
import { wavToMp3 } from './encode'

/**
 * Voice-clip cache (M8; per adventure since M17): `adventures/{adventureId}/ttsClips/{id}` +
 * `media/{ownerUid}/{adventureId}/voice/{id}.mp3`. The id is a hash of what is said and how —
 * pipeline version, model, voice, style and the normalised text — so the same line in the same
 * voice is generated once per adventure (replays are free). Only a miss costs the player voice
 * units (`DAILY_TTS_LIMIT`). An adventure from before M17 also finds its old clips in the global
 * `ttsClips/` cache (read-only).
 *
 *   miss:  claim (generating + token, units charged) → model → MP3 → upload → ready
 *   hit:   ready → URL, free
 *   busy:  another request is generating it → wait for it (up to TTS_WAIT_MS)
 *   error: failed (units refunded); the next request may try again
 */

export interface ClipSpec {
  text: string
  voice: string
  style: string
}

export const TtsClipDocSchema = z.object({
  id: z.string(),
  status: z.enum(['generating', 'ready', 'failed']),
  voice: z.string(),
  style: z.string(),
  model: z.string(),
  version: z.int(),
  chars: z.int(),
  path: z.string().nullable(),
  url: z.string().nullable(),
  bytes: z.int().nullable(),
  durationMs: z.int().nullable(),
  claim: z.object({ token: z.string(), atMs: z.number() }).nullable(),
  error: z.string().nullable(),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
})
export type TtsClipDoc = z.infer<typeof TtsClipDocSchema>

export const ttsPaths = { clip: (uid: string, adventureId: string, id: string) => storagePaths.voice(uid, adventureId, id) }

/** Whitespace-normalised, length-capped text: what is actually read (and hashed). */
export function normaliseSpeech(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_TTS_CHARS)
}

export function clipId(spec: ClipSpec, model: string = MODELS.tts): string {
  return sha256(JSON.stringify([TTS_PIPELINE_VERSION, model, spec.voice, spec.style.trim().toLowerCase(), normaliseSpeech(spec.text)])).slice(0, 40)
}

/** Voice units a clip costs: 1 per started TTS_CHARS_PER_UNIT characters. */
export function clipUnits(text: string): number {
  return Math.max(1, Math.ceil(normaliseSpeech(text).length / TTS_CHARS_PER_UNIT))
}

export type ClipResult =
  | { status: 'ready'; url: string; cached: boolean }
  | { status: 'daily_limit'; resetsAtMs: number }
  | { status: 'unavailable'; reason: string }

export interface ClipDeps {
  /**
   * M18: the speakLine callable passes `() => geminiForPlayer(player)` (resolved only on a miss);
   * the default (owner's uid → payer) is the same rule for callers without a Player.
   */
  gemini: GeminiSource
  store: AssetFileStore
  now: () => number
  sleep: (ms: number) => Promise<void>
}

export function defaultClipDeps(): ClipDeps {
  return { gemini: geminiForOwner, store: firebaseAssetStore(), now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }
}

function parseClip(data: unknown): TtsClipDoc | null {
  const parsed = TtsClipDocSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/** Which adventure a clip is for: its owner (who is charged and whose prefix holds the file) and media home. */
export interface ClipOwner {
  uid: string
  adventureId: string
  /** An adventure from before M17: its old clips are also looked up in the global cache. */
  legacy: boolean
}

/** Return a playable URL for the clip, generating it (and charging the player) on a miss. */
export async function synthesiseClip(owner: ClipOwner, spec: ClipSpec, deps: ClipDeps = defaultClipDeps()): Promise<ClipResult> {
  const text = normaliseSpeech(spec.text)
  if (!text) return { status: 'unavailable', reason: 'nothing to read' }
  const { uid, adventureId } = owner
  const id = clipId(spec)
  const ref = refs.ttsClip(adventureId, id)
  const units = clipUnits(text)
  const token = randomUUID()
  const startedAtMs = deps.now()

  type Claim = { kind: 'hit'; url: string } | { kind: 'wait' } | { kind: 'limit' } | { kind: 'generate'; day: string }
  const claim = await db().runTransaction(async (tx): Promise<Claim> => {
    const doc = parseClip((await tx.get(ref)).data())
    if (doc?.status === 'ready' && doc.url) return { kind: 'hit', url: doc.url }
    if (doc?.status === 'generating' && doc.claim && startedAtMs - doc.claim.atMs < TTS_CLAIM_TTL_MS) return { kind: 'wait' }
    if (!doc && owner.legacy) {
      const old = parseClip((await tx.get(legacyRefs.ttsClip(id))).data())
      if (old?.status === 'ready' && old.url) return { kind: 'hit', url: old.url }
    }
    const user = await tx.get(refs.user(uid))
    const alloc = allocateTts(user.get('quota'), startedAtMs, units)
    if (!alloc.granted) return { kind: 'limit' }
    const next: TtsClipDoc = {
      id,
      status: 'generating',
      voice: spec.voice,
      style: spec.style,
      model: MODELS.tts,
      version: TTS_PIPELINE_VERSION,
      chars: text.length,
      path: null,
      url: null,
      bytes: null,
      durationMs: null,
      claim: { token, atMs: startedAtMs },
      error: null,
      createdAtMs: doc?.createdAtMs ?? startedAtMs,
      updatedAtMs: startedAtMs,
    }
    tx.set(ref, next)
    tx.set(refs.user(uid), { quota: { tts: alloc.quota } }, { merge: true })
    return { kind: 'generate', day: alloc.quota.day }
  })

  if (claim.kind === 'hit') return { status: 'ready', url: claim.url, cached: true }
  if (claim.kind === 'limit') return { status: 'daily_limit', resetsAtMs: nextUtcMidnight(startedAtMs) }
  if (claim.kind === 'wait') return waitForClip(adventureId, id, deps)

  try {
    const gemini = await providerFrom(deps.gemini, uid)
    const speech = await gemini.textToSpeech({ model: MODELS.tts, text, voice: spec.voice, style: spec.style, tag: 'tts' })
    const mp3 = wavToMp3(speech.audio)
    const path = ttsPaths.clip(uid, adventureId, id)
    const url = await deps.store.savePublic(path, mp3.data, mp3.mimeType)
    const done = await db().runTransaction(async (tx) => {
      const doc = parseClip((await tx.get(ref)).data())
      if (!(await liveAdventureOwner(adventureId, tx))) return null
      if (doc?.claim?.token !== token) return doc?.status === 'ready' && doc.url ? doc.url : url
      tx.update(ref, { status: 'ready', path, url, bytes: mp3.data.length, durationMs: mp3.durationMs, claim: null, error: null, updatedAtMs: deps.now() })
      return url
    })
    if (done === null) {
      // The save was deleted while the clip was made: leave nothing behind (the units stay spent).
      await deps.store.remove(path).catch(() => undefined)
      return { status: 'unavailable', reason: 'the adventure was deleted' }
    }
    return { status: 'ready', url: done, cached: false }
  } catch (err) {
    console.warn('voice clip failed', id, keyProblemOf(err) ? `the player’s Gemini key: ${keyProblemOf(err)!.problem}` : err)
    await failClip(adventureId, id, token, err, deps.now())
    await refundUnits(uid, claim.day, units)
    return { status: 'unavailable', reason: 'the voice model failed' }
  }
}

async function waitForClip(adventureId: string, id: string, deps: ClipDeps): Promise<ClipResult> {
  const deadline = deps.now() + TTS_WAIT_MS
  while (deps.now() < deadline) {
    await deps.sleep(500)
    const doc = parseClip((await refs.ttsClip(adventureId, id).get()).data())
    if (doc?.status === 'ready' && doc.url) return { status: 'ready', url: doc.url, cached: true }
    if (!doc || doc.status === 'failed') return { status: 'unavailable', reason: 'the voice model failed' }
  }
  return { status: 'unavailable', reason: 'timed out waiting for the clip' }
}

async function failClip(adventureId: string, id: string, token: string, err: unknown, nowMs: number): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = refs.ttsClip(adventureId, id)
      const doc = parseClip((await tx.get(ref)).data())
      if (doc?.claim?.token === token) tx.update(ref, { status: 'failed', claim: null, error: String(err instanceof Error ? err.message : err).slice(0, 300), updatedAtMs: nowMs })
    })
  } catch (e) {
    console.error('could not mark voice clip failed', id, e)
  }
}

async function refundUnits(uid: string, day: string, units: number): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const user = await tx.get(refs.user(uid))
      const q = refundTts(user.get('quota'), day, units)
      if (q) tx.set(refs.user(uid), { quota: { tts: q } }, { merge: true })
    })
  } catch (err) {
    console.warn('voice refund failed', uid, err)
  }
}
