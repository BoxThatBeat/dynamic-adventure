import { EMULATOR_PROJECT_ID, type Orientation, type ThemeDoc } from '@adventure/shared'
import { getStorage } from 'firebase-admin/storage'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { getAllowances, updateSettings } from '../../src/callables/settings'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { DAILY_IMAGE_LIMIT, DAILY_MUSIC_LIMIT, DAILY_TTS_LIMIT, DAILY_TURN_LIMIT, MAX_THEMES_PER_ADVENTURE } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { assetBucketName, firebaseAssetStore } from '../../src/images/storage'
import { runThemeJob } from '../../src/music/job'
import { callableRequest } from '../request'

/**
 * M9 through the real callables against the Firestore and Storage emulators (MockGemini):
 * character themes (generated once and reused across adventures, caps, the player's setting),
 * optional picture edits switched off, settings validation and allowances. The theme trigger is
 * simulated by running its body (`runThemeJob`), like images.int.test.ts does for assets.
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) throw new Error('Emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'

function req(data: unknown, uid: string | null): CallableRequest {
  return callableRequest(data, uid ?? undefined)
}
const responseOf = (r: TextRequest) => (r.messages.at(-1)!.parts[0] as { functionResponse: { response: Record<string, unknown> } }).functionResponse.response
const adventureTurn = async (id: string) => ((await db().doc(`adventures/${id}`).get()).get('turn') as number | undefined) ?? 0
const call = {
  create: async (uid: string) => {
    mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy', ORIENTATION))))
    return (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
  },
  turn: async (uid: string, id: string, text: string) => takeTurn.run(req({ adventureId: id, text, orientation: ORIENTATION, expectedTurn: await adventureTurn(id) }, uid)),
  settings: (uid: string | null, patch: unknown) => updateSettings.run(req({ patch }, uid)),
  allowances: (uid: string | null) => getAllowances.run(req({}, uid)),
  action: (uid: string, id: string, action: unknown) => playerAction.run(req({ adventureId: id, action, orientation: ORIENTATION }, uid)),
}
const userDoc = async (uid: string) => (await db().doc(`users/${uid}`).get()).data() ?? {}
const character = async (id: string, charId: string) => (await db().doc(`adventures/${id}/characters/${charId}`).get()).data()!
/** M17: every adventure's themes and pictures (collection groups; there is nothing global any more). */
const themeDocs = async () => (await db().collectionGroup('themes').get()).docs.map((d) => d.data() as ThemeDoc)
const assetKinds = async () => (await db().collectionGroup('assets').get()).docs.map((d) => String(d.get('kind')))
const themeDeps = () => ({ gemini: mock, store: firebaseAssetStore(), now: Date.now })

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

const stats = { maxHp: 12, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } }
const person = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  description: 'Keeps the lanterns of the old quarter burning, soot on the sleeves.',
  spritePrompt: 'a lamplighter with a long pole',
  role: 'npc',
  hostile: false,
  species: 'human',
  personality: 'wry, tired',
  goal: 'relight the lanterns',
  stats,
  trust: 10,
  ...extra,
})

/** A new adventure in which `who` appears and speaks to the player (log entry 1). */
async function meet(uid: string, who: Record<string, unknown>): Promise<{ id: string; charId: string }> {
  const id = await call.create(uid)
  let charId = ''
  mock.queueText(MockGemini.toolCalls([{ name: 'spawn_character', args: who }]), (r) => {
    charId = String(responseOf(r).characterId)
    return MockGemini.toolCalls([{ name: 'speak', args: { characterId: charId, line: 'Mind the soot.', emotion: 'wry' } }])
  })
  await call.turn(uid, id, 'hello')
  return { id, charId }
}

beforeAll(async () => {
  await clearFirestore()
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
})

describe('character themes (M9)', () => {
  it('a named character the player talks to gets one theme, generated once and reused by another adventure', async () => {
    const a = await meet('mus-a', person('Mira'))
    const mira = await character(a.id, a.charId)
    expect(mira.themeId).toMatch(/^[a-f0-9]{40}$/)
    expect(mira.themeSongUrl).toBeNull()
    expect(mock.calls.music).toHaveLength(0) // a turn never waits for music
    const [pending] = await themeDocs()
    expect(pending).toMatchObject({ id: mira.themeId, status: 'pending', model: 'lyria-3-clip-preview' })
    expect(pending!.prompt).toMatch(/^Instrumental only/)
    expect(pending!.prompt).not.toContain('Mira')
    expect((await userDoc('mus-a')).quota.music).toEqual({ day: utcDay(Date.now()), count: 1 })
    expect((await db().doc(`adventures/${a.id}`).get()).get('themesRequested')).toBe(1)

    // The trigger body generates it once; a duplicate delivery is skipped.
    const results = await Promise.all([runThemeJob(a.id, mira.themeId, themeDeps()), runThemeJob(a.id, mira.themeId, themeDeps())])
    expect(results.sort()).toEqual(['ready', 'skipped'])
    expect(mock.calls.music).toHaveLength(1)
    const ready = (await db().doc(`adventures/${a.id}/themes/${mira.themeId}`).get()).data() as ThemeDoc
    expect(ready).toMatchObject({ status: 'ready', attempts: 1, file: { mimeType: 'audio/mpeg' } })
    expect(ready.file!.path).toBe(`media/mus-a/${a.id}/themes/${mira.themeId}.mp3`)
    expect(ready.file!.url).toContain(encodeURIComponent(ready.file!.path))
    expect((await db().doc(`themes/${mira.themeId}`).get()).exists).toBe(false) // nothing global (M17)
    const [meta] = await getStorage().bucket(assetBucketName()).file(ready.file!.path).getMetadata()
    expect(meta.contentType).toBe('audio/mpeg')
    expect(meta.cacheControl).toContain('immutable')

    // The next save fills in the URL for the present character.
    await call.turn('mus-a', a.id, 'look around')
    expect((await character(a.id, a.charId)).themeSongUrl).toBe(ready.file!.url)

    // M17: another player's adventure with the same character prompt shares nothing: its own
    // theme (same content id), requested and charged there.
    const b = await meet('mus-b', person('Mira'))
    const theirs = await character(b.id, b.charId)
    expect(theirs).toMatchObject({ themeId: mira.themeId, themeSongUrl: null })
    expect((await db().doc(`adventures/${b.id}/themes/${mira.themeId}`).get()).get('status')).toBe('pending')
    expect((await userDoc('mus-b')).quota.music.count).toBe(1)
    expect((await db().doc(`adventures/${b.id}`).get()).get('themesRequested')).toBe(1)
    expect(await themeDocs()).toHaveLength(2)
  })

  it('minor characters and characters nobody dealt with get no theme', async () => {
    const id = await call.create('mus-minor')
    mock.queueText(
      MockGemini.toolCalls([
        { name: 'spawn_character', args: person('Giant Rat', { role: 'enemy', hostile: true, species: 'rat', description: 'A rat the size of a dog.' }) },
        { name: 'spawn_character', args: person('Oswin', { description: 'A quiet man by the wall.' }) },
      ]),
    )
    await call.turn('mus-minor', id, 'look')
    const chars = (await db().collection(`adventures/${id}/characters`).get()).docs.map((d) => d.data())
    expect(chars.map((c) => c.themeId)).toEqual([null, null])
    expect((await userDoc('mus-minor')).quota?.music).toBeUndefined()
  })

  it('themes switched off in settings: nothing is requested or paid for', async () => {
    await call.settings('mus-off', { music: { themes: false } })
    const { id, charId } = await meet('mus-off', person('Brannoc', { role: 'merchant' }))
    expect((await character(id, charId)).themeId).toBeNull()
    expect((await userDoc('mus-off')).quota?.music).toBeUndefined()
    expect((await themeDocs()).filter((t) => t.prompt.includes('travelling merchant'))).toHaveLength(0)
  })

  it('per-adventure cap: an adventure that has paid for its themes requests no more', async () => {
    const { id } = await meet('mus-cap', person('Quill', { role: 'merchant', description: 'A pedlar with a cart.' }))
    expect((await db().doc(`adventures/${id}`).get()).get('themesRequested')).toBe(1)
    await db().doc(`adventures/${id}`).update({ themesRequested: MAX_THEMES_PER_ADVENTURE })
    const before = (await themeDocs()).length
    let selka = ''
    mock.queueText(MockGemini.toolCalls([{ name: 'spawn_character', args: person('Selka', { description: 'A ferrywoman with a lantern.' }) }]), (r) => {
      selka = String(responseOf(r).characterId)
      return MockGemini.toolCalls([{ name: 'speak', args: { characterId: selka, line: 'Fare, please.' } }])
    })
    await call.turn('mus-cap', id, 'hello')
    expect((await character(id, selka)).themeId).toBeNull()
    expect(await themeDocs()).toHaveLength(before)
    expect((await userDoc('mus-cap')).quota.music.count).toBe(1)
  })

  it('per-player daily cap: over DAILY_MUSIC_LIMIT nothing is requested; the game goes on', async () => {
    await db().doc('users/mus-day').set({ quota: { music: { day: utcDay(Date.now()), count: DAILY_MUSIC_LIMIT } } })
    const { id, charId } = await meet('mus-day', person('Tamsin', { description: 'A cartographer with inky fingers.' }))
    expect((await character(id, charId)).themeId).toBeNull()
    expect((await userDoc('mus-day')).quota.music.count).toBe(DAILY_MUSIC_LIMIT)
    expect((await db().collection(`adventures/${id}/turns`).get()).size).toBe(2)
  })

  it('a failed generation is retried at the next meeting (bounded), then becomes ready', async () => {
    const { id, charId } = await meet('mus-fail', person('Orla', { description: 'A beekeeper in a veiled hat.' }))
    const themeId = (await character(id, charId)).themeId as string
    mock.queueMusic(new Error('model overloaded'))
    expect(await runThemeJob(id, themeId, themeDeps())).toBe('failed')
    expect((await db().doc(`adventures/${id}/themes/${themeId}`).get()).data()).toMatchObject({ status: 'failed', attempts: 1, error: expect.stringContaining('overloaded') })
    await call.turn('mus-fail', id, 'wait')
    expect((await db().doc(`adventures/${id}/themes/${themeId}`).get()).get('status')).toBe('pending')
    expect((await userDoc('mus-fail')).quota.music.count).toBe(2)
    expect(await runThemeJob(id, themeId, themeDeps())).toBe('ready')
  })
})

describe('optional picture edits switched off (M9)', () => {
  it('scene and appearance edits off: the story records the change as text, no image edit is queued', async () => {
    await call.settings('gen-off', { generation: { sceneEdits: false, appearanceEdits: false, woundedSprites: false } })
    const { id, charId } = await meet('gen-off', person('Hesk', { description: 'A gatekeeper with a crooked spear.' }))
    const kindsBefore = await assetKinds()
    mock.queueText(
      MockGemini.toolCalls([
        { name: 'scar_room', args: { description: 'The walls are scorched', editPrompt: 'add scorch marks' } },
        { name: 'alter_character_appearance', args: { characterId: charId, variantKey: 'armoured', description: 'now wears plate', editPrompt: 'add plate armour' } },
        { name: 'damage', args: { targetId: charId, amount: 4, cause: 'a falling beam' } },
        { name: 'damage', args: { targetId: charId, amount: 4, cause: 'another beam' } },
      ]),
    )
    await call.turn('gen-off', id, 'burn it all')
    const turn = (await db().doc(`adventures/${id}/turns/2`).get()).data()!
    const types = (turn.events as Array<{ type: string; drawn?: boolean }>).filter((e) => e.type === 'room_scarred' || e.type === 'appearance_altered')
    expect(types).toEqual([expect.objectContaining({ type: 'room_scarred', drawn: false }), expect.objectContaining({ type: 'appearance_altered', drawn: false })])
    expect((turn.events as Array<{ type: string }>).some((e) => e.type === 'image_requested')).toBe(false)
    const hesk = await character(id, charId)
    expect(hesk.stats.hp).toBeLessThanOrEqual(6)
    expect(hesk.sprite.variants.map((v: { key: string; drawn: boolean }) => [v.key, v.drawn])).toEqual([['armoured', false]])
    expect(await assetKinds()).toEqual(kindsBefore)

    // Back on: the same kind of change is drawn (one edit queued).
    await call.settings('gen-off', { generation: { sceneEdits: true } })
    mock.queueText(MockGemini.toolCalls([{ name: 'scar_room', args: { description: 'Ivy covers the gate', editPrompt: 'add ivy' } }]))
    await call.turn('gen-off', id, 'wait')
    expect((await assetKinds()).filter((k) => k === 'room_scar')).toHaveLength(1)
  })
})

describe('settings and allowances (M9)', () => {
  it('patches are validated with the schema; unknown keys and bad values are refused; each player has their own', async () => {
    const saved = await call.settings('set-a', { display: { textSize: 'large', hotspots: 'outlined' }, play: { defaultPreset: 'noir' } })
    expect(saved.settings).toMatchObject({ display: { textSize: 'large', hotspots: 'outlined', showDice: true }, play: { defaultPreset: 'noir', confirmDrop: true }, music: { themes: true } })
    await expect(call.settings('set-a', { display: { textSize: 'gigantic' } })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call.settings('set-a', { generation: { dailyImages: 500 } })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call.settings('set-a', { limits: { turns: 1000 } })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call.settings(null, { music: { themes: false } })).rejects.toMatchObject({ code: 'unauthenticated' })
    // An M8-era document keeps its values and gains the new defaults.
    await db().doc('users/set-old/private/settings').set({ audio: { muted: true, masterVolume: 0.5 }, voice: { characters: false, narration: false, volume: 1 }, updatedAtMs: 1 })
    const migrated = await call.settings('set-old', { music: { volume: 0.2 } })
    expect(migrated.settings).toMatchObject({ audio: { muted: true, masterVolume: 0.5, pauseInBackground: true }, voice: { characters: false }, music: { themes: true, volume: 0.2 }, generation: { sceneEdits: true } })
    expect((await db().doc('users/set-b/private/settings').get()).exists).toBe(false)
  })

  it('getAllowances reports today’s use against the limits, read-only, for the caller only', async () => {
    await db().doc('users/allow-a').set({ quota: { day: utcDay(Date.now()), turns: 7, images: { day: utcDay(Date.now()), count: 3 }, tts: { day: '2000-01-01', count: 99 }, music: { day: utcDay(Date.now()), count: 2 } } })
    const res = await call.allowances('allow-a')
    expect(res).toMatchObject({
      turns: { used: 7, limit: DAILY_TURN_LIMIT },
      images: { used: 3, limit: DAILY_IMAGE_LIMIT },
      voice: { used: 0, limit: DAILY_TTS_LIMIT },
      music: { used: 2, limit: DAILY_MUSIC_LIMIT },
    })
    expect(res.resetsAtMs).toBeGreaterThan(Date.now())
    expect((await call.allowances('allow-b')).turns.used).toBe(0)
    await expect(call.allowances(null)).rejects.toMatchObject({ code: 'unauthenticated' })
    expect((await userDoc('allow-a')).quota.turns).toBe(7)
  })

  it('playerAction honours the wounded-sprite setting too', async () => {
    await call.settings('gen-act', { generation: { woundedSprites: false } })
    const id = await call.create('gen-act')
    let enemy = ''
    mock.queueText(MockGemini.toolCalls([{ name: 'spawn_character', args: person('Grub', { role: 'enemy', hostile: true, species: 'goblin', stats: { ...stats, maxHp: 4, agility: -2, armor: 0 } }) }]), (r) => {
      enemy = String(responseOf(r).characterId)
      return MockGemini.toolCalls([{ name: 'attack', args: { attackerId: 'player', targetId: enemy } }])
    })
    await call.turn('gen-act', id, 'attack')
    for (let i = 0; i < 6; i++) {
      const c = await character(id, enemy)
      if (c.status !== 'active') break
      await call.action('gen-act', id, { kind: 'combat_attack', targetId: enemy, itemId: null })
    }
    const grub = await character(id, enemy)
    expect(grub.sprite.variants).toEqual([])
    expect((await assetKinds()).filter((k) => k === 'sprite_variant')).toHaveLength(0)
  })
})
