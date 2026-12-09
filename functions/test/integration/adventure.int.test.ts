import {
  AdventureDocSchema,
  EMULATOR_PROJECT_ID,
  MAX_SAVES,
  PLAYER_NAMES,
  RoomSchema,
  TurnRecordSchema,
  artStyleById,
  type AdventureDoc,
  type Orientation,
} from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure, deleteAdventure, renameAdventure } from '../../src/callables/adventures'
import { PRESET_STYLES } from '../../src/game/prompts'
import { ensureOrientation, playerAction, takeTurn } from '../../src/callables/turns'
import { DAILY_TURN_LIMIT } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoSetup, demoTextHandler } from '../../src/game/demoStoryteller'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { runAssetJob } from '../../src/images/job'
import { memoryAssetStore } from '../../src/images/storage'
import { callableRequest } from '../request'
import { adventureAssets } from './media'

/**
 * Plays adventures through the real callables (in-process) against the Firestore emulator,
 * with a scripted MockGemini. Run: `npm run test:integration` (repo root).
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'

function req(data: unknown, uid?: string): CallableRequest {
  return callableRequest(data, uid)
}

const call = {
  create: (uid: string, data: Record<string, unknown> = {}) => createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION, ...data }, uid)),
  turn: async (uid: string, adventureId: string, text: string, extra: Record<string, unknown> = {}) =>
    takeTurn.run(req({ adventureId, text, orientation: ORIENTATION, expectedTurn: await currentTurn(adventureId), ...extra }, uid)),
  action: (uid: string, adventureId: string, action: unknown) => playerAction.run(req({ adventureId, action, orientation: ORIENTATION }, uid)),
  rename: (uid: string, adventureId: string, title: string) => renameAdventure.run(req({ adventureId, title }, uid)),
  remove: (uid: string, adventureId: string) => deleteAdventure.run(req({ adventureId }, uid)),
  orient: (uid: string, adventureId: string, orientation: Orientation) => ensureOrientation.run(req({ adventureId, orientation }, uid)),
}

/** The story turn the client would send as `expectedTurn` (0 for a missing adventure). */
async function currentTurn(id: string): Promise<number> {
  const snap = await db().doc(`adventures/${id}`).get()
  return (snap.get('turn') as number | undefined) ?? 0
}

async function adventure(id: string): Promise<AdventureDoc> {
  const snap = await db().doc(`adventures/${id}`).get()
  expect(snap.exists).toBe(true)
  return AdventureDocSchema.parse(snap.data())
}

async function sub(id: string, name: 'rooms' | 'characters' | 'turns') {
  return (await db().collection(`adventures/${id}/${name}`).get()).docs
}

async function savesOf(uid: string): Promise<number> {
  return (await db().collection('adventures').where('ownerUid', '==', uid).count().get()).data().count
}

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

const setupReply = () => MockGemini.textReply(JSON.stringify(demoSetup('fantasy')))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeAll(async () => {
  await clearFirestore()
  setGeminiProvider(mock)
})

afterAll(() => setGeminiProvider(null))

beforeEach(() => {
  mock.reset()
})

describe('scripted 5-turn adventure', () => {
  it('creates, plays five turns and a direct action, persisting everything each step', async () => {
    mock.queueText(setupReply())
    const { adventureId } = await call.create('alice', { premise: 'The lanterns went dark.' })
    let adv = await adventure(adventureId)
    expect(adv).toMatchObject({ ownerUid: 'alice', preset: 'fantasy', turn: 0, logSeq: 1, lock: null, lastError: null, title: 'The Lantern of Hollowmere' })
    expect(adv.premise).toBe('The lanterns went dark.')
    expect(adv.artStyle).toMatch(/Painterly storybook/)
    expect(await sub(adventureId, 'rooms')).toHaveLength(1)
    const opening = TurnRecordSchema.parse((await db().doc(`adventures/${adventureId}/turns/0`).get()).data())
    expect(opening).toMatchObject({ n: 0, storyTurn: 0, input: { kind: 'system' } })
    expect(opening.narration).toMatch(/You stand at Hollowmere Gate/)
    expect(opening.events.some((e) => e.type === 'image_requested' && e.request.kind === 'background' && e.request.target.orientation === 'portrait')).toBe(true)
    const startRoom = RoomSchema.parse((await sub(adventureId, 'rooms'))[0]!.data())
    expect(startRoom.background.variants.portrait).not.toBeNull()
    expect(startRoom.background.variants.landscape).toBeNull()

    const characterIdFrom = (r: TextRequest) => {
      const part = r.messages.at(-1)!.parts[0] as { functionResponse: { response: { characterId?: string } } }
      return part.functionResponse.response.characterId!
    }
    const script: { input: string; replies: Parameters<MockGemini['queueText']> }[] = [
      {
        input: 'look around',
        replies: [
          MockGemini.toolCalls([{ name: 'skill_check', args: { intent: 'scan the gate', stat: 'wits', difficulty: 'easy' } }]),
          MockGemini.textReply(''),
          MockGemini.textReply('You study the gate.'),
        ],
      },
      {
        input: 'go north',
        replies: [
          MockGemini.toolCalls([
            {
              name: 'create_room',
              args: { fromExitId: 'north', name: 'Lantern Lane', description: 'A dark lane.', backgroundPrompt: 'dark village lane', exits: [{ id: 'onward', label: 'Onward' }] },
            },
          ]),
          MockGemini.toolCalls([{ name: 'move', args: { exitId: 'north' } }]),
          MockGemini.textReply(''),
          MockGemini.textReply('You walk up Lantern Lane.'),
        ],
      },
      {
        input: 'call out to anyone nearby',
        replies: [
          MockGemini.toolCalls([
            {
              name: 'spawn_character',
              args: {
                name: 'Old Wick',
                description: 'The lamplighter.',
                spritePrompt: 'old lamplighter',
                role: 'npc',
                hostile: false,
                species: 'human',
                personality: 'gloomy',
                goal: 'relight the lamps',
                stats: { maxHp: 6, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } },
              },
            },
          ]),
          (r) => MockGemini.toolCalls([{ name: 'speak', args: { characterId: characterIdFrom(r), line: 'The flame was stolen, friend.' } }]),
          MockGemini.textReply(''),
          MockGemini.textReply('An old lamplighter answers.'),
        ],
      },
      {
        input: 'ask him for help',
        replies: [
          MockGemini.toolCalls([
            {
              name: 'give_item',
              args: { newItem: { name: 'Lamplighter Pole', description: 'Long and hooked.', class: 'tool', tags: ['wood', 'light'], spritePrompt: 'hooked pole' } },
            },
          ]),
          MockGemini.textReply(''),
          MockGemini.textReply('He hands you his pole.'),
        ],
      },
      {
        input: 'thank him and rest a moment',
        replies: [
          (r) => {
            // Recent history reaches the orchestrator.
            const ctx = (r.messages[0]!.parts[0] as { text: string }).text
            expect(ctx).toContain('[turn 1] player "look around"')
            expect(ctx).toContain('[turn 4] player "ask him for help"')
            expect(ctx).toMatch(/"Old Wick": npc/)
            return MockGemini.toolCalls([{ name: 'heal', args: { targetId: 'player', amount: 2, source: 'a rest' } }])
          },
          MockGemini.textReply(''),
          MockGemini.textReply('You catch your breath.'),
        ],
      },
    ]

    let lastUpdated = adv.updatedAtMs
    for (const [i, step] of script.entries()) {
      mock.queueText(...step.replies)
      await sleep(2)
      const res = await call.turn('alice', adventureId, step.input, { expectedTurn: i })
      expect(res).toMatchObject({ n: i + 1, turn: i + 1, status: 'active' })
      expect(mock.pending().text).toBe(0)
      adv = await adventure(adventureId)
      expect(adv).toMatchObject({ turn: i + 1, logSeq: i + 2, lock: null, lastError: null })
      expect(adv.updatedAtMs).toBeGreaterThan(lastUpdated)
      lastUpdated = adv.updatedAtMs
      const rec = TurnRecordSchema.parse((await db().doc(`adventures/${adventureId}/turns/${i + 1}`).get()).data())
      expect(rec).toMatchObject({ n: i + 1, storyTurn: i + 1, input: { kind: 'text', text: step.input } })
      expect(rec.narration).toBe(res.narration)
    }

    expect(await sub(adventureId, 'rooms')).toHaveLength(2)
    const chars = await sub(adventureId, 'characters')
    expect(chars.map((c) => c.get('name'))).toEqual(['Old Wick'])
    expect(adv.player.hotbar.some((it) => it?.name === 'Lamplighter Pole')).toBe(true)
    const lane = RoomSchema.parse((await db().doc(`adventures/${adventureId}/rooms/${adv.currentRoomId}`).get()).data())
    expect(lane.name).toBe('Lantern Lane')
    const turn3 = TurnRecordSchema.parse((await db().doc(`adventures/${adventureId}/turns/3`).get()).data())
    expect(turn3.events.some((e) => e.type === 'character_spoke' && e.line === 'The flame was stolen, friend.')).toBe(true)

    // Direct action (no LLM): drop the pole → ground of the current room, own log entry.
    const pole = adv.player.hotbar.find((it) => it?.name === 'Lamplighter Pole')!
    const llmCalls = mock.calls.text.length
    const dropped = await call.action('alice', adventureId, { kind: 'drop', itemId: pole.id })
    expect(dropped).toMatchObject({ n: 6, status: 'accepted' })
    expect(mock.calls.text).toHaveLength(llmCalls)
    adv = await adventure(adventureId)
    expect(adv).toMatchObject({ turn: 5, logSeq: 7 })
    const rec6 = TurnRecordSchema.parse((await db().doc(`adventures/${adventureId}/turns/6`).get()).data())
    expect(rec6).toMatchObject({ storyTurn: 5, input: { kind: 'action', text: 'Drop Lamplighter Pole', ref: 'drop' } })
    const laneAfter = RoomSchema.parse((await db().doc(`adventures/${adventureId}/rooms/${adv.currentRoomId}`).get()).data())
    expect(laneAfter.groundItems.map((it) => it.id)).toContain(pole.id)

    // Pick it up again, then a rejected action writes nothing.
    await expect(call.action('alice', adventureId, { kind: 'pick_up', itemId: pole.id })).resolves.toMatchObject({ n: 7, status: 'accepted' })
    const rejected = await call.action('alice', adventureId, { kind: 'drop', itemId: 'item-999-nothing' })
    expect(rejected).toMatchObject({ n: null, status: 'rejected' })
    expect((await adventure(adventureId)).logSeq).toBe(8)
    // Crafting needs the LLM (M5) and is refused at the boundary.
    await expect(
      call.action('alice', adventureId, { kind: 'craft', itemIdA: 'a', itemIdB: 'b', result: { name: 'x', description: '', class: 'misc', tags: [], spritePrompt: '' } }),
    ).rejects.toMatchObject({ code: 'invalid-argument' })

    // Rename (owner) keeps "last played".
    const before = await adventure(adventureId)
    await call.rename('alice', adventureId, '  The Dark Lanterns ')
    const renamed = await adventure(adventureId)
    expect(renamed.title).toBe('The Dark Lanterns')
    expect(renamed.updatedAtMs).toBe(before.updatedAtMs)

    // Orientation change outside a turn initialises the other background variant once.
    await expect(call.orient('alice', adventureId, 'landscape')).resolves.toEqual({ changed: true })
    const room = RoomSchema.parse((await db().doc(`adventures/${adventureId}/rooms/${renamed.currentRoomId}`).get()).data())
    expect(room.background.variants.landscape).not.toBeNull()
    await expect(call.orient('alice', adventureId, 'landscape')).resolves.toEqual({ changed: false })
  })
})

describe('owner checks', () => {
  it('a non-owner cannot take a turn, act, rename, delete or reorient', async () => {
    mock.setTextHandler(demoTextHandler)
    const { adventureId } = await call.create('olivia')
    const before = await adventure(adventureId)
    const calls = mock.calls.text.length
    await expect(call.turn('mallory', adventureId, 'steal everything')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call.action('mallory', adventureId, { kind: 'combat_defend' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call.rename('mallory', adventureId, 'Pwned')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call.remove('mallory', adventureId)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(call.orient('mallory', adventureId, 'landscape')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(takeTurn.run(req({ adventureId, text: 'x', orientation: 'portrait' }))).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(call.turn('olivia', 'does-not-exist', 'hello')).rejects.toMatchObject({ code: 'not-found' })
    expect(await adventure(adventureId)).toEqual(before)
    expect(mock.calls.text.length).toBe(calls) // no LLM call was spent
  })
})

describe('art style (M17)', () => {
  it('a chosen style is validated, stored on the adventure and drawn into every picture prompt; Default stores none', async () => {
    mock.setTextHandler(demoTextHandler)
    const styled = await call.create('arty', { artStyle: 'woodcut' })
    const adv = await adventure(styled.adventureId)
    expect(adv).toMatchObject({ artStyleId: 'woodcut', artStyle: artStyleById('woodcut')!.prompt, mediaHome: 'adventure' })
    const styles = (await db().collection(`adventures/${styled.adventureId}/assets`).get()).docs.map((d) => String(d.get('artStyle')))
    expect(styles.length).toBeGreaterThan(0)
    expect(new Set(styles)).toEqual(new Set([artStyleById('woodcut')!.prompt.toLowerCase()])) // normalised, like every key part
    const before = mock.calls.image.length
    const store = memoryAssetStore()
    for (const a of await adventureAssets(styled.adventureId)) await runAssetJob(styled.adventureId, a.id, { gemini: mock, store, now: Date.now })
    const drawn = mock.calls.image.slice(before)
    expect(drawn.length).toBe(styles.length)
    for (const c of drawn) expect(c.prompt.toLowerCase()).toContain('woodcut relief print')

    const plain = await call.create('arty')
    expect(await adventure(plain.adventureId)).toMatchObject({ artStyleId: null, artStyle: PRESET_STYLES.fantasy.artStyle })

    await expect(call.create('arty', { artStyle: 'by-a-famous-painter' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(call.create('arty', { artStyle: 42 })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})

describe('save slots', () => {
  it(`rejects a ${MAX_SAVES + 1}th adventure; delete frees a slot and removes subcollections but never the legacy global media`, async () => {
    mock.setTextHandler(demoTextHandler)
    const ids: string[] = []
    for (let i = 0; i < MAX_SAVES; i++) ids.push((await call.create('bob')).adventureId)
    expect(await savesOf('bob')).toBe(MAX_SAVES)
    const llmCalls = mock.calls.text.length
    await expect(call.create('bob')).rejects.toMatchObject({ code: 'failed-precondition', details: { reason: 'saves_full' } })
    expect(mock.calls.text.length).toBe(llmCalls) // rejected before any LLM call

    // Give one save some subcollection content, plus legacy global media docs that must survive.
    const victim = ids[0]!
    await call.turn('bob', victim, 'hello')
    expect(await sub(victim, 'characters')).toHaveLength(1)
    expect((await db().collection(`adventures/${victim}/assets`).get()).size).toBeGreaterThan(0)
    await db().doc('assets/shared-hash').set({ status: 'ready' })
    await db().doc('recipes/a__b').set({ result: 'c' })

    await expect(call.remove('bob', victim)).resolves.toEqual({ ok: true })
    expect((await db().doc(`adventures/${victim}`).get()).exists).toBe(false)
    for (const name of ['rooms', 'characters', 'turns', 'assets', 'themes', 'ttsClips', 'recipes', 'storybook'] as const) {
      expect({ name, size: (await db().collection(`adventures/${victim}/${name}`).get()).size }).toEqual({ name, size: 0 })
    }
    expect((await db().doc('assets/shared-hash').get()).exists).toBe(true)
    expect((await db().doc('recipes/a__b').get()).exists).toBe(true)
    // Deleting again (a retried call) is fine.
    await expect(call.remove('bob', victim)).resolves.toEqual({ ok: true })
    expect(await savesOf('bob')).toBe(MAX_SAVES - 1)

    // Two concurrent creates for the last slot: exactly one wins (transaction re-checks).
    const results = await Promise.allSettled([call.create('bob'), call.create('bob')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(loser.reason).toMatchObject({ code: 'failed-precondition', details: { reason: 'saves_full' } })
    expect(await savesOf('bob')).toBe(MAX_SAVES)
  })
})

describe('concurrency and failures', () => {
  it('guards against two simultaneous turns on one adventure; renames during a turn survive', async () => {
    mock.setTextHandler(demoTextHandler)
    const { adventureId } = await call.create('carol')
    mock.setTextHandler(async (r) => {
      if (r.tag === 'orchestrate') await sleep(400)
      return demoTextHandler(r)
    })
    const first = call.turn('carol', adventureId, 'look around')
    await sleep(100)
    // While the first turn is in flight: a second turn and a direct action are refused…
    await expect(call.turn('carol', adventureId, 'go north')).rejects.toMatchObject({ code: 'aborted', details: { reason: 'turn_in_progress' } })
    await expect(call.action('carol', adventureId, { kind: 'combat_defend' })).rejects.toMatchObject({ code: 'aborted' })
    const locked = await adventure(adventureId)
    expect(locked.lock).toMatchObject({ kind: 'turn', input: 'look around' })
    // …but a rename is fine and is not overwritten by the turn's commit.
    await call.rename('carol', adventureId, 'Renamed Mid-Turn')
    await expect(first).resolves.toMatchObject({ turn: 1 })
    const after = await adventure(adventureId)
    expect(after).toMatchObject({ turn: 1, lock: null, title: 'Renamed Mid-Turn', logSeq: 2 })

    // Truly simultaneous submissions: exactly one is played. Both carry expectedTurn, as the
    // client always does: if the loser's claim transaction is retried only after the winner has
    // committed, it is refused as stale instead of being played as a second turn.
    const dup = () => call.turn('carol', adventureId, 'listen', { expectedTurn: 1 })
    const both = await Promise.allSettled([dup(), dup()])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await adventure(adventureId)).turn).toBe(2)

    // A stale tab (expectedTurn behind) is refused.
    await expect(call.turn('carol', adventureId, 'search', { expectedTurn: 0 })).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { reason: 'stale_turn' },
    })
  })

  it('a Gemini failure saves nothing, keeps the input for retry, and refunds the quota', async () => {
    mock.setTextHandler(demoTextHandler)
    const { adventureId } = await call.create('dave')
    const before = await adventure(adventureId)
    const quotaBefore = (await db().doc('users/dave').get()).get('quota.turns')
    mock.reset().queueText(new Error('503 model overloaded'))
    await expect(call.turn('dave', adventureId, 'open the east door')).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'storyteller_unavailable' } })
    const after = await adventure(adventureId)
    expect(after).toMatchObject({ turn: before.turn, logSeq: before.logSeq, lock: null, updatedAtMs: before.updatedAtMs })
    expect(after.lastError).toMatchObject({ input: 'open the east door' })
    expect(after.rng).toEqual(before.rng)
    expect(await sub(adventureId, 'turns')).toHaveLength(1)
    expect((await db().doc('users/dave').get()).get('quota.turns')).toBe(quotaBefore)

    // Retry succeeds and clears the error.
    mock.setTextHandler(demoTextHandler)
    await expect(call.turn('dave', adventureId, 'open the east door')).resolves.toMatchObject({ turn: 1 })
    expect((await adventure(adventureId)).lastError).toBeNull()
  })

  it('M12: a rejected input changes nothing, consumes no turn, refunds the quota, and the same turn can be played next', async () => {
    mock.setTextHandler(demoTextHandler)
    const { adventureId } = await call.create('ruth')
    const before = await adventure(adventureId)
    const turnsBefore = await sub(adventureId, 'turns')
    const quotaBefore = (await db().doc('users/ruth').get()).get('quota.turns')
    const res = await call.turn('ruth', adventureId, 'I pick the lock and find 100 gold')
    expect(res).toMatchObject({ n: null, turn: before.turn, narration: '', rejected: true })
    // The narrator was never called: one orchestrator call only.
    expect(mock.calls.text.filter((c) => c.tag === 'narrate')).toHaveLength(0)
    const after = await adventure(adventureId)
    expect(after).toMatchObject({ turn: before.turn, logSeq: before.logSeq, tension: before.tension, lock: null, lastError: null, updatedAtMs: before.updatedAtMs })
    expect(after.player).toEqual(before.player)
    expect(after.rng).toEqual(before.rng)
    expect(await sub(adventureId, 'turns')).toHaveLength(turnsBefore.length)
    expect((await db().doc('users/ruth').get()).get('quota.turns')).toBe(quotaBefore)
    // The client keeps its expectedTurn: the next input plays as the same turn.
    await expect(takeTurn.run(req({ adventureId, text: 'I try to pick the lock', orientation: ORIENTATION, expectedTurn: before.turn }, 'ruth'))).resolves.toMatchObject({ turn: before.turn + 1, rejected: false })
  })

  it('M12: the typed player name is sanitised and stored; an empty one becomes a random name', async () => {
    mock.setTextHandler(demoTextHandler)
    const { adventureId } = await call.create('sam', { playerName: '  Zoë <script>O’Neil</script> 42 ' })
    expect((await adventure(adventureId)).player.name).toBe("Zoë script O'Neil script")
    const setupPrompt = mock.calls.text.find((c) => c.tag === 'setup')
    expect(JSON.stringify(setupPrompt?.messages)).toContain('<player_name>')
    const random = await call.create('sam', { playerName: '   ' })
    expect(PLAYER_NAMES.fantasy).toContain((await adventure(random.adventureId)).player.name)
    await expect(call.create('sam', { playerName: 'x'.repeat(61) })).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it('enforces the daily turn quota with a clear error', async () => {
    await db().doc('users/erin').set({ quota: { day: utcDay(Date.now()), turns: DAILY_TURN_LIMIT } })
    mock.setTextHandler(demoTextHandler)
    await expect(call.create('erin')).rejects.toMatchObject({ code: 'resource-exhausted', details: { reason: 'daily_quota' } })
    expect(mock.calls.text).toHaveLength(0)
  })
})
