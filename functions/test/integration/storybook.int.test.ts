import {
  AdventureDocSchema,
  EMULATOR_PROJECT_ID,
  RoomSchema,
  StorybookDocSchema,
  TurnRecordSchema,
  roomPictures,
  seedRng,
  storyVisits,
  type AdventureDoc,
  type GetStorybookResponse,
  type Room,
  type TurnRecord,
} from '@adventure/shared'
import { FieldValue } from 'firebase-admin/firestore'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure, deleteAdventure } from '../../src/callables/adventures'
import { getStorybook } from '../../src/callables/storybook'
import { takeTurn } from '../../src/callables/turns'
import { DAILY_STORYBOOK_LIMIT, STORYBOOK_CLAIM_TTL_MS } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoTextHandler, installDemoStoryteller } from '../../src/game/demoStoryteller'
import { TAGS } from '../../src/game/pipeline'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M15: the storybook callable against the Firestore emulator, with the demo storyteller playing
 * a few turns through real callables first. Only the storybook's own model calls are counted
 * (`tag: storybook`).
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost) throw new Error('emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const log = async (id: string): Promise<TurnRecord[]> => (await db().collection(`adventures/${id}/turns`).orderBy('n').get()).docs.map((d) => TurnRecordSchema.parse(d.data()))
const roomsOf = async (id: string): Promise<Record<string, Room>> =>
  Object.fromEntries((await db().collection(`adventures/${id}/rooms`).get()).docs.map((d) => [d.id, RoomSchema.parse(d.data())]))
const storybookCalls = () => mock.calls.text.filter((r) => r.tag === TAGS.storybook)
const book = (id: string) => db().doc(`adventures/${id}/storybook/book`)
const ask = (uid: string, id: string) => getStorybook.run(callableRequest({ adventureId: id }, uid)) as Promise<GetStorybookResponse>

/** A short adventure through the real callables that reaches several places, then marked ended. */
async function finishedAdventure(uid: string, seed: string, end = true): Promise<string> {
  const { adventureId: id } = await createAdventure.run(callableRequest({ preset: 'fantasy', orientation: 'portrait' }, uid))
  await db().doc(`adventures/${id}`).update({ rng: seedRng(seed) })
  // "onward" walks through unexplored ways while the act still needs places (M13), and talks.
  for (const text of ['hello, is anyone there?', 'onward', 'onward', 'onward', 'onward']) {
    await takeTurn.run(callableRequest({ adventureId: id, text, orientation: 'portrait', expectedTurn: (await adventure(id)).turn }, uid))
  }
  if (end) await db().doc(`adventures/${id}`).update({ status: 'ended', ending: { outcome: 'victory', summary: 'The lantern burned again.', turn: (await adventure(id)).turn } })
  return id
}

beforeAll(async () => {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear Firestore: ${res.status}`)
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  installDemoStoryteller(mock.reset())
})

describe('storybook (M15)', () => {
  it('is written once from the log: every place once, in visit order, with its final pictures; then served from the store', async () => {
    const uid = 'sb-once'
    const id = await finishedAdventure(uid, 'once')
    const [adv, records, rooms] = [await adventure(id), await log(id), await roomsOf(id)]
    const visits = storyVisits(adv, records, rooms)
    expect(visits.length).toBeGreaterThanOrEqual(3)

    const first = await ask(uid, id)
    expect(storybookCalls()).toHaveLength(1)
    expect(first.cached).toBe(false)
    expect(first.storybook).toMatchObject({ title: adv.title, playerName: adv.player.name, outcome: 'victory', preset: 'fantasy', source: 'model' })
    expect(first.storybook.passages.map((p) => p.roomId)).toEqual(visits.map((v) => v.roomId))
    for (const p of first.storybook.passages) {
      expect(p.roomName).toBe(rooms[p.roomId]!.name)
      expect(p.pictures).toEqual(roomPictures(rooms[p.roomId]!))
      expect(p.text).toContain(adv.player.name)
    }
    // Played in portrait: every place has a portrait picture to show, newest link first.
    expect(first.storybook.passages.every((p) => p.pictures.portrait.length > 0)).toBe(true)
    // The model was told the hero's name and given the player's own words fenced as data.
    const prompt = (storybookCalls()[0] as TextRequest).messages[0]!.parts[0] as { text: string }
    expect(prompt.text).toContain(`<player_name>${adv.player.name}</player_name>`)
    expect(prompt.text).toContain('<player_input>hello, is anyone there?</player_input>')

    // Stored once, server-side; counted once against the daily cap.
    const stored = StorybookDocSchema.parse((await book(id).get()).data())
    expect(stored).toMatchObject({ status: 'ready', claim: null, source: 'model', logSeq: adv.logSeq })
    expect((await db().doc(`users/${uid}`).get()).get('quota.storybooks')).toEqual({ day: utcDay(Date.now()), count: 1 })

    // Again: the stored book, no model call, not counted again.
    const again = await ask(uid, id)
    expect(again.cached).toBe(true)
    expect(storybookCalls()).toHaveLength(1)
    expect(again.storybook.passages).toEqual(first.storybook.passages)
    expect((await db().doc(`users/${uid}`).get()).get('quota.storybooks.count')).toBe(1)
  })

  it('a double tap makes one model call: the second request waits for the first one\'s book', async () => {
    const uid = 'sb-double'
    const id = await finishedAdventure(uid, 'double')
    mock.queueText((req) => new Promise((resolve) => setTimeout(() => resolve(demoTextHandler(req)), 1500)))
    const [a, b] = await Promise.all([ask(uid, id), ask(uid, id)])
    expect(storybookCalls()).toHaveLength(1)
    expect(a.storybook.passages).toEqual(b.storybook.passages)
    expect([a.cached, b.cached].sort()).toEqual([false, true])
    expect((await db().doc(`users/${uid}`).get()).get('quota.storybooks.count')).toBe(1)
  })

  it('only the owner, only once the adventure has ended', async () => {
    const id = await finishedAdventure('sb-owner', 'owner', false)
    await expect(ask('sb-owner', id)).rejects.toMatchObject({ code: 'failed-precondition', details: { reason: 'adventure_not_ended' } })
    await db().doc(`adventures/${id}`).update({ status: 'ended', ending: { outcome: 'tragedy', summary: 'Too late.', turn: 5 } })
    await expect(ask('sb-stranger', id)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(getStorybook.run(callableRequest({ adventureId: 'no/such' }, 'sb-owner'))).rejects.toMatchObject({ code: 'invalid-argument' })
    expect(storybookCalls()).toHaveLength(0)
    expect((await book(id).get()).exists).toBe(false)
  })

  it('the daily cap stops a new book before any model call; stored books still open', async () => {
    const uid = 'sb-cap'
    const done = await finishedAdventure(uid, 'cap-1')
    await ask(uid, done)
    const id = await finishedAdventure(uid, 'cap-2')
    await db().doc(`users/${uid}`).set({ quota: { storybooks: { day: utcDay(Date.now()), count: DAILY_STORYBOOK_LIMIT } } }, { merge: true })
    mock.calls.text.length = 0
    await expect(ask(uid, id)).rejects.toMatchObject({ code: 'resource-exhausted', details: { reason: 'daily_quota' } })
    expect(storybookCalls()).toHaveLength(0)
    expect((await book(id).get()).exists).toBe(false)
    expect((await ask(uid, done)).cached).toBe(true)
  })

  it('a failed model call stores nothing and refunds; the next try writes it', async () => {
    const uid = 'sb-fail'
    const id = await finishedAdventure(uid, 'fail')
    mock.queueText(new Error('503 overloaded'))
    await expect(ask(uid, id)).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'storyteller_unavailable' } })
    expect((await book(id).get()).exists).toBe(false)
    expect((await db().doc(`users/${uid}`).get()).get('quota.storybooks.count')).toBe(0)
    const res = await ask(uid, id)
    expect(res).toMatchObject({ cached: false, storybook: { source: 'model' } })
    expect(storybookCalls()).toHaveLength(2)
  })

  it('two unusable replies give a book assembled from the stored narration (stored, not an error)', async () => {
    const uid = 'sb-fallback'
    const id = await finishedAdventure(uid, 'fallback')
    mock.queueText(MockGemini.textReply('not json'), MockGemini.textReply('{"passages": 3}'))
    const res = await ask(uid, id)
    expect(res.storybook.source).toBe('fallback')
    const records = await log(id)
    expect(res.storybook.passages[0]!.text.replace(/\s+/g, ' ')).toContain(records[0]!.narration.replace(/\s+/g, ' ').slice(0, 40))
    expect(StorybookDocSchema.parse((await book(id).get()).data()).passages.every((p) => p.filled)).toBe(true)
    expect((await ask(uid, id)).cached).toBe(true)
  })

  it('an old save (no firstVisits, no pacing profile) gets every place from its log', async () => {
    const uid = 'sb-old'
    const id = await finishedAdventure(uid, 'old')
    const expected = storyVisits(await adventure(id), await log(id), await roomsOf(id)).map((v) => v.roomId)
    await db().doc(`adventures/${id}`).update({ firstVisits: FieldValue.delete(), pacingProfile: FieldValue.delete(), encounters: FieldValue.delete() })
    expect((await adventure(id)).firstVisits).toEqual([])
    const res = await ask(uid, id)
    expect(res.storybook.passages.map((p) => p.roomId)).toEqual(expected)
  })

  it('a claim abandoned by a crashed request is taken over; deleting the adventure deletes its book', async () => {
    const uid = 'sb-stale'
    const id = await finishedAdventure(uid, 'stale')
    const now = Date.now()
    await book(id).set({ version: 1, status: 'generating', claim: { token: 'gone', atMs: now - STORYBOOK_CLAIM_TTL_MS - 1 }, passages: [], source: null, model: null, logSeq: 0, createdAtMs: now, updatedAtMs: now })
    const res = await ask(uid, id)
    expect(res.cached).toBe(false)
    expect(storybookCalls()).toHaveLength(1)
    await deleteAdventure.run(callableRequest({ adventureId: id }, uid))
    expect((await book(id).get()).exists).toBe(false)
  })
})
