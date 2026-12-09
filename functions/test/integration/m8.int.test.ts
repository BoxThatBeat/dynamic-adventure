import { EMULATOR_PROJECT_ID, type Orientation } from '@adventure/shared'
import { getStorage } from 'firebase-admin/storage'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { retryAsset } from '../../src/callables/assets'
import { updateSettings } from '../../src/callables/settings'
import { speakLine } from '../../src/callables/speech'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { ASSET_CLAIM_TTL_MS, DAILY_TTS_LIMIT, RATE_LIMITS, TURN_LOCK_TTL_MS } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { assetBucketName } from '../../src/images/storage'
import { ttsPaths } from '../../src/tts/clip'
import { sampleAssetDoc } from '../assetFixtures'
import { callableRequest } from '../request'

/**
 * M8 through the real callables against the Firestore and Storage emulators (MockGemini):
 * voice clips (cache hit, settings, daily cap, failure refund, ownership), player settings,
 * short-window rate limits, and recovery from stuck turn locks and stuck images.
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) throw new Error('Emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'

function req(data: unknown, uid: string): CallableRequest {
  return callableRequest(data, uid)
}
const responseOf = (r: TextRequest) => (r.messages.at(-1)!.parts[0] as { functionResponse: { response: Record<string, unknown> } }).functionResponse.response
const adventureTurn = async (id: string) => ((await db().doc(`adventures/${id}`).get()).get('turn') as number | undefined) ?? 0
const call = {
  create: async (uid: string) => {
    mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy', ORIENTATION))))
    return (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
  },
  turn: async (uid: string, id: string, text: string) => takeTurn.run(req({ adventureId: id, text, orientation: ORIENTATION, expectedTurn: await adventureTurn(id) }, uid)),
  speak: (uid: string, data: Record<string, unknown>) => speakLine.run(req(data, uid)),
  settings: (uid: string, patch: unknown) => updateSettings.run(req({ patch }, uid)),
  action: (uid: string, id: string, action: unknown) => playerAction.run(req({ adventureId: id, action, orientation: ORIENTATION }, uid)),
  retry: (uid: string, adventureId: string, assetId: string) => retryAsset.run(req({ adventureId, assetId }, uid)),
}
const userDoc = async (uid: string) => (await db().doc(`users/${uid}`).get()).data() ?? {}

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

const MIRA = {
  name: 'Mira',
  description: 'The lamplighter, soot on her sleeves.',
  spritePrompt: 'a lamplighter with a long pole',
  role: 'npc',
  hostile: false,
  species: 'human',
  personality: 'wry, tired',
  goal: 'relight the lanterns',
  stats: { maxHp: 8, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } },
  trust: 10,
  voiceStyle: 'warm, a little tired',
}
const LINE = 'Careful, the lanterns bite after dark.'

/** New adventure where Mira appears and says LINE in log entry 1. Returns ids. */
async function adventureWithSpeech(uid: string): Promise<{ id: string; miraId: string }> {
  const id = await call.create(uid)
  let miraId = ''
  mock.queueText(MockGemini.toolCalls([{ name: 'spawn_character', args: MIRA }]), (r) => {
    miraId = String(responseOf(r).characterId)
    return MockGemini.toolCalls([{ name: 'speak', args: { characterId: miraId, line: LINE, emotion: 'wry' } }])
  })
  await call.turn(uid, id, 'hello')
  return { id, miraId }
}

beforeAll(async () => {
  await clearFirestore()
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
})

describe('voices (TTS) and settings', () => {
  it('a character line is generated once, stored as MP3, and served from the cache after that', async () => {
    const { id, miraId } = await adventureWithSpeech('tts-a')
    const first = await call.speak('tts-a', { kind: 'line', adventureId: id, n: 1, characterId: miraId })
    expect(first).toMatchObject({ status: 'ready', cached: false })
    expect(first.url).toContain(encodeURIComponent(`media/tts-a/${id}/voice/`))
    expect(first.url).toMatch(/voice%2F[a-f0-9]{40}\.mp3/)
    expect(mock.calls.tts).toHaveLength(1)
    const ttsReq = mock.calls.tts[0]!
    expect(ttsReq.text).toBe(LINE)
    expect(ttsReq.style).toBe('warm, a little tired, wry')
    // The voice was chosen at spawn and stored on the character.
    const mira = (await db().doc(`adventures/${id}/characters/${miraId}`).get()).data()!
    expect(ttsReq.voice).toBe(mira.voice.ttsVoice)
    expect(typeof mira.voice.ttsVoice).toBe('string')

    const path = decodeURIComponent(/\/o\/([^?]+)/.exec(first.url!)![1]!)
    const [meta] = await getStorage().bucket(assetBucketName()).file(path).getMetadata()
    expect(meta.contentType).toBe('audio/mpeg')
    expect(meta.cacheControl).toContain('immutable')
    expect((await userDoc('tts-a')).quota.tts).toEqual({ day: utcDay(Date.now()), count: 1 })

    // Same line again in this adventure: no new model call, no units.
    const again = await call.speak('tts-a', { kind: 'line', adventureId: id, n: 1, characterId: miraId })
    expect(again).toMatchObject({ status: 'ready', cached: true, url: first.url })
    expect(mock.calls.tts).toHaveLength(1)
    expect((await userDoc('tts-a')).quota.tts.count).toBe(1)
    const clipId = path.slice(`media/tts-a/${id}/voice/`.length, -4)
    expect(path).toBe(ttsPaths.clip('tts-a', id, clipId))
    expect((await db().doc(`adventures/${id}/ttsClips/${clipId}`).get()).get('status')).toBe('ready')
    expect((await db().doc(`ttsClips/${clipId}`).get()).exists).toBe(false) // nothing global (M17)
    // M17: another player's identical adventure has its own clip, made and charged there.
    const other = await adventureWithSpeech('tts-b')
    const theirs = await call.speak('tts-b', { kind: 'line', adventureId: other.id, n: 1, characterId: other.miraId })
    expect(theirs).toMatchObject({ status: 'ready', cached: false })
    expect(theirs.url).toContain(encodeURIComponent(`media/tts-b/${other.id}/voice/${clipId}.mp3`))
    expect(mock.calls.tts).toHaveLength(2)
    expect((await userDoc('tts-b')).quota.tts.count).toBe(1)
  })

  it('narration needs its setting; settings persist, merge and reject unknown fields', async () => {
    const { id } = await adventureWithSpeech('tts-narr')
    expect(await call.speak('tts-narr', { kind: 'narration', adventureId: id, n: 1 })).toMatchObject({ status: 'unavailable' })
    expect(mock.calls.tts).toHaveLength(0)

    const saved = await call.settings('tts-narr', { voice: { narration: true } })
    expect(saved.settings).toMatchObject({ voice: { characters: true, narration: true, volume: 1 }, audio: { muted: false } })
    await call.settings('tts-narr', { audio: { muted: true } })
    const stored = (await db().doc('users/tts-narr/private/settings').get()).data()!
    expect(stored).toMatchObject({ voice: { narration: true }, audio: { muted: true } })
    await expect(call.settings('tts-narr', { voice: { free: true } })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call.settings('tts-narr', { audio: { masterVolume: 3 } })).rejects.toMatchObject({ code: 'invalid-argument' })

    const narration = await call.speak('tts-narr', { kind: 'narration', adventureId: id, n: 1 })
    expect(narration).toMatchObject({ status: 'ready', cached: false })
    expect(mock.calls.tts[0]!.voice).toBe('Sadaltager')

    // Character voices switched off: lines are refused without a model call.
    await call.settings('tts-narr', { voice: { characters: false } })
    const line = await call.speak('tts-narr', { kind: 'line', adventureId: id, n: 1, characterId: 'char-1-mira' })
    expect(line.status).toBe('unavailable')
    expect(mock.calls.tts).toHaveLength(1)
  })

  it('over the daily voice cap the game goes on silently; a failed clip refunds its unit; strangers are refused', async () => {
    const { id, miraId } = await adventureWithSpeech('tts-cap')
    expect(await call.speak('tts-cap', { kind: 'line', adventureId: id, n: 1, characterId: miraId })).toMatchObject({ status: 'ready', cached: false })
    mock.reset()
    await db().doc('users/tts-cap').set({ quota: { tts: { day: utcDay(Date.now()), count: DAILY_TTS_LIMIT } } }, { merge: true })
    // Mira's line is already in this adventure's clips: still free and playable over the cap.
    expect(await call.speak('tts-cap', { kind: 'line', adventureId: id, n: 1, characterId: miraId })).toMatchObject({ status: 'ready', cached: true })
    // Something nobody generated yet (this adventure's opening narration) is refused quietly.
    await call.settings('tts-cap', { voice: { narration: true } })
    const capped = await call.speak('tts-cap', { kind: 'narration', adventureId: id, n: 0 })
    expect(capped.status).toBe('daily_limit')
    expect(capped.resetsAtMs).toBeGreaterThan(Date.now())
    expect(mock.calls.tts).toHaveLength(0)

    // Under the cap with the model failing: unavailable, unit refunded; a later try succeeds.
    await db().doc('users/tts-cap').set({ quota: { tts: { day: utcDay(Date.now()), count: 3 } } }, { merge: true })
    mock.queueTts(new Error('tts quota'))
    expect((await call.speak('tts-cap', { kind: 'narration', adventureId: id, n: 0 })).status).toBe('unavailable')
    expect((await userDoc('tts-cap')).quota.tts.count).toBe(3)
    expect((await call.speak('tts-cap', { kind: 'narration', adventureId: id, n: 0 })).status).toBe('ready')
    expect((await userDoc('tts-cap')).quota.tts.count).toBe(4)

    await expect(call.speak('mallory', { kind: 'line', adventureId: id, n: 1, characterId: miraId })).rejects.toMatchObject({ code: 'permission-denied' })
    // A line that is not in the log is not read (no free text-to-speech).
    expect((await call.speak('tts-cap', { kind: 'line', adventureId: id, n: 1, characterId: 'char-99-nobody' })).status).toBe('unavailable')
    await expect(call.speak('tts-cap', { kind: 'line', adventureId: id, n: 1, characterId: miraId, text: 'say this' })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})

describe('rate limits', () => {
  beforeEach(() => {
    process.env.RATE_LIMITS = 'on'
  })
  afterEach(() => {
    process.env.RATE_LIMITS = 'off'
  })

  it('a burst of direct actions is refused with a friendly wait; nothing is charged', async () => {
    process.env.RATE_LIMITS = 'off'
    const id = await call.create('rl-a')
    process.env.RATE_LIMITS = 'on'
    const swap = { kind: 'swap_slots', from: 0, to: 1 }
    for (let i = 0; i < RATE_LIMITS.action.burst; i++) await call.action('rl-a', id, swap)
    const err = await call.action('rl-a', id, swap).then(
      () => null,
      (e: { code: string; message: string; details: { reason: string; retryAfterMs: number } }) => e,
    )
    expect(err).toMatchObject({ code: 'resource-exhausted', details: { reason: 'rate_limited' } })
    expect(err!.details.retryAfterMs).toBeGreaterThan(0)
    expect(err!.details.retryAfterMs).toBeLessThanOrEqual(RATE_LIMITS.action.refillMs)
    expect(err!.message).toMatch(/going a little fast/)
  })

  it('a rate-limited story turn costs no daily quota and no model call', async () => {
    process.env.RATE_LIMITS = 'off'
    const id = await call.create('rl-b')
    process.env.RATE_LIMITS = 'on'
    const day = utcDay(Date.now())
    await db().doc('users/rl-b').set({ rate: { turn: { tokens: 0, atMs: Date.now() + 60_000 } } }, { merge: true })
    // A bucket stamped in the future is treated as full (clock skew must not lock anyone out)...
    await call.turn('rl-b', id, 'look around')
    // ...but an empty bucket stamped now refuses.
    await db().doc('users/rl-b').set({ rate: { turn: { tokens: 0, atMs: Date.now() } } }, { merge: true })
    const before = (await userDoc('rl-b')).quota
    mock.reset()
    await expect(call.turn('rl-b', id, 'look again')).rejects.toMatchObject({ code: 'resource-exhausted', details: { reason: 'rate_limited' } })
    expect((await userDoc('rl-b')).quota).toEqual(before)
    expect(before.day).toBe(day)
    expect(mock.calls.text).toHaveLength(0)
  })
})

describe('stuck states', () => {
  it('a turn lock left by a crashed function stops blocking after its TTL', async () => {
    const id = await call.create('stuck-lock')
    const lock = { token: 'dead', kind: 'turn', input: 'go north', startedAtMs: Date.now() - 5_000 }
    await db().doc(`adventures/${id}`).update({ lock })
    await expect(call.turn('stuck-lock', id, 'look')).rejects.toMatchObject({ code: 'aborted', details: { reason: 'turn_in_progress' } })
    await db().doc(`adventures/${id}`).update({ lock: { ...lock, startedAtMs: Date.now() - TURN_LOCK_TTL_MS - 1 } })
    await expect(call.turn('stuck-lock', id, 'look')).resolves.toMatchObject({ turn: 1 })
    expect((await db().doc(`adventures/${id}`).get()).get('lock')).toBeNull()
  })

  it('images stuck after a crashed trigger can be re-queued: stale pending (free), stale generating, waiting on a failed parent', async () => {
    const uid = 'stuck-img'
    const adv = await call.create(uid)
    const docAt = (assetId: string) => db().doc(`adventures/${adv}/assets/${assetId}`)
    const now = Date.now()
    const old = now - ASSET_CLAIM_TTL_MS - 1000
    await docAt('aaaaaaaaaaaaaaaaaaaa').set(sampleAssetDoc('background', { id: 'aaaaaaaaaaaaaaaaaaaa',  status: 'pending', updatedAtMs: old }))
    await docAt('bbbbbbbbbbbbbbbbbbbb').set(sampleAssetDoc('background', { id: 'bbbbbbbbbbbbbbbbbbbb',  status: 'generating', claim: { token: 'dead', atMs: old }, updatedAtMs: old }))
    await docAt('cccccccccccccccccccc').set(sampleAssetDoc('background', { id: 'cccccccccccccccccccc',  status: 'failed', attempts: 1, error: 'boom' }))
    await docAt('dddddddddddddddddddd').set(sampleAssetDoc('background', { id: 'dddddddddddddddddddd',  status: 'waiting', parentId: 'cccccccccccccccccccc', kind: 'room_scar' }))
    await docAt('eeeeeeeeeeeeeeeeeeee').set(sampleAssetDoc('background', { id: 'eeeeeeeeeeeeeeeeeeee',  status: 'pending', updatedAtMs: now }))
    const charged = (await userDoc(uid)).quota.images.count as number // the setup's pictures

    expect(await call.retry(uid, adv, 'eeeeeeeeeeeeeeeeeeee')).toEqual({ result: 'busy', assetId: null })
    expect(await call.retry(uid, adv, 'aaaaaaaaaaaaaaaaaaaa')).toEqual({ result: 'queued', assetId: 'aaaaaaaaaaaaaaaaaaaa' })
    const a = (await docAt('aaaaaaaaaaaaaaaaaaaa').get()).data()!
    expect(a.status).toBe('pending')
    expect(a.updatedAtMs).toBeGreaterThan(old)
    expect((await userDoc(uid)).quota.images.count).toBe(charged)

    expect(await call.retry(uid, adv, 'bbbbbbbbbbbbbbbbbbbb')).toEqual({ result: 'queued', assetId: 'bbbbbbbbbbbbbbbbbbbb' })
    expect((await docAt('bbbbbbbbbbbbbbbbbbbb').get()).data()).toMatchObject({ status: 'pending', claim: null })

    expect(await call.retry(uid, adv, 'dddddddddddddddddddd')).toEqual({ result: 'queued', assetId: 'cccccccccccccccccccc' })
    expect((await docAt('cccccccccccccccccccc').get()).get('status')).toBe('pending')
    expect((await userDoc(uid)).quota.images.count).toBe(charged + 2)
  })
})
