import {
  AdventureDocSchema,
  EMULATOR_PROJECT_ID,
  MAX_SAVES,
  LEGACY_PACING,
  PACING,
  ROOMS,
  TurnRecordSchema,
  seedRng,
  storyVisits,
  adventureStats,
  RoomSchema,
  CharacterSchema,
  type AdventureDoc,
  type Character,
  type Orientation,
  type Room,
  type TurnRecord,
} from '@adventure/shared'
import { FieldValue } from 'firebase-admin/firestore'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure, deleteAdventure, renameAdventure } from '../../src/callables/adventures'
import { craftItems } from '../../src/callables/crafting'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { installDemoStoryteller } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M7 through the real callables against the Firestore emulator, played with the deterministic
 * demo storyteller: adventures driven to each kind of ending, read-only afterwards, still counted
 * toward the save limit until deleted. Fixed RNG seeds; a "near the end" world is reached by
 * setting the pacing fields directly (the full-length path is covered by one real playthrough).
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost) throw new Error('emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const PORTRAIT: Orientation = 'portrait'

function req(data: unknown, uid: string): CallableRequest {
  return callableRequest(data, uid)
}

const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const log = async (id: string): Promise<TurnRecord[]> => (await db().collection(`adventures/${id}/turns`).orderBy('n').get()).docs.map((d) => TurnRecordSchema.parse(d.data()))
const savesOf = async (uid: string) => (await db().collection('adventures').where('ownerUid', '==', uid).count().get()).data().count

async function create(uid: string, seed: string): Promise<string> {
  const { adventureId } = await createAdventure.run(req({ preset: 'fantasy', orientation: PORTRAIT }, uid))
  await db().doc(`adventures/${adventureId}`).update({ rng: seedRng(seed) })
  return adventureId
}
const turn = async (uid: string, id: string, text: string) => takeTurn.run(req({ adventureId: id, text, orientation: PORTRAIT, expectedTurn: (await adventure(id)).turn }, uid))

/** Late enough in act 3 for an ending (M13: the long pacing). */
const LATE = PACING.minTotalTurnsToEnd + 5

/**
 * Test-only fast path: jump the pacing fields to late in act 3 (the guards still decide). M13: the
 * act's owed fight counts as fought, so no engine ambush gets in the way of the ending under test.
 */
async function lateInActThree(id: string, turnNo = LATE): Promise<void> {
  // M11: the main quest is done by now too (a victory needs it; the full-length run plays it out).
  const objectives = (await adventure(id)).objectives.map((o) =>
    o.kind === 'primary'
      ? { ...o, status: 'completed' as const, closedTurn: turnNo - 1, steps: o.steps.map((m) => ({ ...m, completedTurn: turnNo - 1, gates: m.gates.map((g) => ({ ...g, state: 'done' as const, doneTurn: turnNo - 1 })) })) }
      : o,
  )
  const encounters = [{ turn: turnNo - 1, act: 3, by: 'story' }]
  await db().doc(`adventures/${id}`).update({ act: 3, turn: turnNo, actStartedTurn: turnNo - PACING.acts[3].minTurns - 2, tension: 70, objectives, encounters })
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

describe('endings (M7)', () => {
  it('a full-length playthrough reaches its ending inside the window, and premature endings are refused', async () => {
    const uid = 'm7-full'
    const id = await create(uid, 'full-1')
    // "finish" asks for the ending every turn; the guards turn it into act advances, new places,
    // the owed trader and fights (it attacks in a fight) and rising tension until the ending is allowed.
    for (let i = 0; i < 110 && (await adventure(id)).status === 'active'; i++) await turn(uid, id, 'finish the quest')
    const adv = await adventure(id)
    expect(adv).toMatchObject({ status: 'ended', act: 3, ending: { outcome: 'victory' } })
    // Fights take dice-dependent turns, so the earliest allowed turn or a little after it.
    expect(adv.turn).toBeGreaterThanOrEqual(PACING.minTotalTurnsToEnd)
    expect(adv.turn).toBeLessThanOrEqual(PACING.softTurnLimit)
    const records = await log(id)
    const acts = records.flatMap((r) => r.events.filter((e) => e.type === 'act_advanced'))
    expect(acts.map((e) => e.type === 'act_advanced' && e.to)).toEqual([2, 3])
    const endEntry = records.at(-1)!
    expect(endEntry.events.some((e) => e.type === 'adventure_ended' && e.outcome === 'victory')).toBe(true)
    // The demo's epilogue narration closes the story.
    expect(endEntry.narration).toContain('the story closes')
    // Stats and the storybook's places come out of the stored data alone (M15: the visit order
    // from the log matches M13's firstVisits, and every place the player stood in is there once).
    const rooms = Object.fromEntries((await db().collection(`adventures/${id}/rooms`).get()).docs.map((d) => [d.id, RoomSchema.parse(d.data())])) as Record<string, Room>
    const characters = Object.fromEntries((await db().collection(`adventures/${id}/characters`).get()).docs.map((d) => [d.id, CharacterSchema.parse(d.data())])) as Record<string, Character>
    const visits = storyVisits(adv, records, rooms)
    expect(visits.map((v) => v.roomId)).toEqual(adv.firstVisits.map((v) => v.roomId))
    expect(visits.every((v) => v.n !== null)).toBe(true)
    expect(new Set(visits.map((v) => v.roomId))).toEqual(new Set(Object.values(rooms).filter((r) => r.visits > 0).map((r) => r.id)))
    // M11 + M13: "finish" worked through the main quest and the places each act needs, met the
    // trader and fought the act's fights on the way (other engine events may join: no exact lists).
    const stats = adventureStats(adv, records, rooms, characters)
    expect(stats.turns).toBe(adv.turn)
    expect(stats.rooms).toBeGreaterThanOrEqual(ROOMS.minPerAct[1] + ROOMS.minPerAct[2])
    expect(stats.fights).toBeGreaterThanOrEqual(3)
    expect(Object.values(characters).some((c) => c.role === 'merchant')).toBe(true)
    const primary = adv.objectives.find((o) => o.kind === 'primary')!
    expect(primary.status).toBe('completed')
    expect(primary.steps.map((m) => m.completedTurn !== null)).toEqual([true, true, true])
    expect(primary.steps.flatMap((m) => m.gates.map((g) => g.state))).toEqual(['done', 'done', 'done', 'done', 'done', 'done'])
    const changes = records.flatMap((r) => r.events.flatMap((e) => (e.type === 'objective_updated' ? [e.change] : [])))
    expect(changes.filter((c) => c === 'milestone')).toHaveLength(2)
    expect(changes.at(-1)).toBe('completed')
  })

  it('each storyteller outcome: victory, bittersweet and tragedy', async () => {
    const uid = 'm7-outcomes'
    const cases = [
      ['finish', 'victory'],
      ['I sacrifice the lantern', 'bittersweet'],
      ['we are too late', 'tragedy'],
    ] as const
    for (const [input, outcome] of cases) {
      const id = await create(uid, `outcome-${outcome}`)
      await lateInActThree(id)
      // One turn early is still refused by the guards (act 3 needs its minimum turns in it).
      await db().doc(`adventures/${id}`).update({ actStartedTurn: LATE - PACING.acts[3].minTurns + 2 })
      await turn(uid, id, input)
      expect((await adventure(id)).status).toBe('active')
      await lateInActThree(id, LATE + 1)
      await turn(uid, id, input)
      const adv = await adventure(id)
      expect(adv).toMatchObject({ status: 'ended', ending: { outcome, turn: LATE + 2 } })
      expect(adv.ending!.summary.length).toBeGreaterThan(20)
    }
    // Defeat comes only from dying (M6's combat test covers the final death); the tool refuses it.
    expect(cases.map((c) => c[1])).not.toContain('defeat')
  })

  it('M13: a save from before M13 (no pacing profile, fight or places log) plays on and ends on the old schedule', async () => {
    const uid = 'm13-old'
    const id = await create(uid, 'old-1')
    await db().doc(`adventures/${id}`).update({ pacingProfile: FieldValue.delete(), encounters: FieldValue.delete(), firstVisits: FieldValue.delete() })
    expect(await adventure(id)).toMatchObject({ pacingProfile: 'legacy', encounters: [], firstVisits: [] })
    for (let i = 0; i < 60 && (await adventure(id)).status === 'active'; i++) await turn(uid, id, 'finish the quest')
    const adv = await adventure(id)
    expect(adv).toMatchObject({ status: 'ended', ending: { outcome: 'victory' } })
    expect(adv.turn).toBeGreaterThanOrEqual(LEGACY_PACING.minTotalTurnsToEnd)
    expect(adv.turn).toBeLessThanOrEqual(LEGACY_PACING.softTurnLimit)
    // Nothing was staged by the engine for it: no ambushes, no trader, no ways opened.
    const placed = (await log(id)).flatMap((r) => r.events.filter((e) => e.type === 'story_placed'))
    expect(placed).toEqual([])
    expect((await db().doc(`adventures/${id}`).get()).get('pacingProfile')).toBe('legacy')
  })

  it('a story still running at the force-end turn is closed (bittersweet) with an epilogue', async () => {
    const uid = 'm7-forced'
    const id = await create(uid, 'forced-1')
    await lateInActThree(id, PACING.forceEndTurn - 1)
    await turn(uid, id, 'I look around the square')
    const adv = await adventure(id)
    expect(adv).toMatchObject({ status: 'ended', turn: PACING.forceEndTurn, ending: { outcome: 'bittersweet' } })
    expect((await log(id)).at(-1)!.narration).toContain('the story closes')
  })

  it('a finished adventure is read-only, still uses a save slot, and can be deleted', async () => {
    const uid = 'm7-readonly'
    const id = await create(uid, 'readonly-1')
    await lateInActThree(id)
    await turn(uid, id, 'finish')
    const ended = await adventure(id)
    expect(ended.status).toBe('ended')
    const entries = (await log(id)).length

    // No more story turns, actions or crafts.
    await expect(turn(uid, id, 'go north')).rejects.toMatchObject({ code: 'failed-precondition', details: { reason: 'adventure_ended' } })
    await expect(playerAction.run(req({ adventureId: id, action: { kind: 'combat_defend' }, orientation: PORTRAIT }, uid))).rejects.toMatchObject({ code: 'failed-precondition' })
    const [a, b] = ended.player.hotbar.filter((it) => !!it)
    await expect(craftItems.run(req({ adventureId: id, itemIdA: a!.id, itemIdB: b!.id, orientation: PORTRAIT }, uid))).rejects.toMatchObject({ code: 'failed-precondition' })
    expect((await log(id)).length).toBe(entries)
    expect((await adventure(id)).turn).toBe(ended.turn)
    // Renaming a finished save is still allowed (it is the player's shelf).
    await renameAdventure.run(req({ adventureId: id, title: 'The Lantern, Lit' }, uid))
    expect((await adventure(id)).title).toBe('The Lantern, Lit')

    // It still counts toward the limit: four more fill the slots and a sixth is refused.
    for (let i = 0; i < MAX_SAVES - 1; i++) await create(uid, `fill-${i}`)
    expect(await savesOf(uid)).toBe(MAX_SAVES)
    await expect(createAdventure.run(req({ preset: 'noir', orientation: PORTRAIT }, uid))).rejects.toMatchObject({ details: { reason: 'saves_full' } })

    // Deleting the finished one frees its slot (and removes its story).
    await deleteAdventure.run(req({ adventureId: id }, uid))
    expect((await db().doc(`adventures/${id}`).get()).exists).toBe(false)
    expect((await db().collection(`adventures/${id}/turns`).get()).size).toBe(0)
    expect(await savesOf(uid)).toBe(MAX_SAVES - 1)
    await createAdventure.run(req({ preset: 'noir', orientation: PORTRAIT }, uid))
    expect(await savesOf(uid)).toBe(MAX_SAVES)
  })
})
