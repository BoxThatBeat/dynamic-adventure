import { AdventureDocSchema, EMULATOR_PROJECT_ID, LEGACY_PACING, PACING, TurnRecordSchema, type AdventureDoc, type Orientation, type TurnRecord } from '@adventure/shared'
import { FieldValue } from 'firebase-admin/firestore'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { craftItems } from '../../src/callables/crafting'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { installDemoStoryteller } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M11 objectives through the real callables against the Firestore emulator, played with the
 * deterministic demo storyteller (plus one scripted proposal): the main quest gates the act and
 * ticks itself, a side quest is proposed, found, delivered and paid, quest items are protected
 * from drop and crafting, a bad proposal is refused with a reason, and a save from before M11
 * (no objectives field) loads and plays without gates.
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost) throw new Error('emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'

const req = (data: unknown, uid: string): CallableRequest => callableRequest(data, uid)
const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const log = async (id: string): Promise<TurnRecord[]> => (await db().collection(`adventures/${id}/turns`).orderBy('n').get()).docs.map((d) => TurnRecordSchema.parse(d.data()))
const create = async (uid: string) => (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
const turn = async (uid: string, id: string, text: string) => takeTurn.run(req({ adventureId: id, text, orientation: ORIENTATION, expectedTurn: (await adventure(id)).turn }, uid))
const action = (uid: string, id: string, a: unknown) => playerAction.run(req({ adventureId: id, action: a, orientation: ORIENTATION }, uid))
const changesIn = (r: TurnRecord) => r.events.flatMap((e) => (e.type === 'objective_updated' ? [`${e.objectiveId} ${e.change}`] : []))
const responseOf = (r: TextRequest) => (r.messages.at(-1)!.parts[0] as { functionResponse: { response: Record<string, unknown> } }).functionResponse.response

beforeAll(async () => {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear Firestore: ${res.status}`)
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  installDemoStoryteller(mock.reset())
})

describe('objectives (M11)', () => {
  it('the main quest is created with the adventure, gates the act, ticks itself and protects its items', async () => {
    const uid = 'm11-main'
    const id = await create(uid)
    let adv = await adventure(id)
    const primary = adv.objectives[0]!
    expect(adv.objectives).toHaveLength(1)
    expect(primary).toMatchObject({ id: 'obj-1', kind: 'primary', status: 'active', title: 'Relight the great lantern' })
    expect(primary.steps.map((m) => m.gates.map((g) => g.label))).toEqual([
      ['Find the old map', 'Reach the mossy passage'],
      ['Find the silver key', 'Reach the collapsed hall'],
      ['Keep the old map safe', 'Climb to the watchtower'],
    ])
    expect(primary.failConditions.map((f) => f.label)).toEqual(['Keep Weary Traveller alive: if they fall, the quest is lost.'])
    // The opening entry announces it.
    expect(changesIn((await log(id))[0]!)).toEqual(['obj-1 added'])

    // "onward" works on the open steps: the map first.
    await turn(uid, id, 'onward')
    adv = await adventure(id)
    const map = adv.player.hotbar.find((it) => it?.name === 'Old Map')!
    expect(map).toBeTruthy()
    expect(adv.objectives[0]!.steps[0]!.gates[0]).toMatchObject({ state: 'done', doneTurn: 1, item: { id: map.id } })
    expect(changesIn((await log(id)).at(-1)!)).toEqual(['obj-1 progress'])

    // A quest item cannot be dropped or crafted away; the reason says why.
    const dropped = await action(uid, id, { kind: 'drop', itemId: map.id })
    expect(dropped).toMatchObject({ status: 'rejected' })
    expect(dropped.narration).toMatch(/needed for the quest "Relight the great lantern"/)
    const hatchet = adv.player.hotbar.find((it) => it && it.id !== map.id && it.class === 'weapon')!
    const textCallsBefore = mock.calls.text.length
    const crafted = await craftItems.run(req({ adventureId: id, itemIdA: map.id, itemIdB: hatchet.id, orientation: ORIENTATION }, uid))
    expect(crafted).toMatchObject({ status: 'rejected' })
    expect(crafted.reason).toMatch(/needed for the quest/)
    expect(mock.calls.text.length).toBe(textCallsBefore) // refused before any model call
    expect((await adventure(id)).player.hotbar.some((it) => it?.id === map.id)).toBe(true)

    // The passage: the act-1 milestone is done, and advance_act is no longer held by the quest.
    await turn(uid, id, 'onward')
    adv = await adventure(id)
    expect(adv.objectives[0]!.steps[0]!.completedTurn).toBe(2)
    expect(changesIn((await log(id)).at(-1)!)).toEqual(['obj-1 progress', 'obj-1 milestone'])
    // M13: act 1 now needs its minimum turns and places too, and a dice-driven fight can take turns on the way;
    // the forced act change bounds it whatever the dice do.
    for (let i = 0; i < PACING.acts[1].forceAfterTurns + 2 && (await adventure(id)).act === 1; i++) await turn(uid, id, 'onward')
    expect((await adventure(id)).act).toBe(2)
    // Act 2's milestone is the one the storyteller is shown now.
    await turn(uid, id, 'look around')
    const ctx = mock.calls.text.filter((r) => r.tag === 'orchestrate').at(-1)!
    const text = (ctx.messages[0]!.parts[0] as { text: string }).text
    expect(text).toContain('Act 2 milestone (needed before advance_act):')
    expect(text).toContain('- [ ] g3 has_item item:"Silver Key"(not in the story yet) — Find the silver key')
  })

  it('a side quest: proposed by a character, found, handed over and paid; a bad proposal is refused with a reason', async () => {
    const uid = 'm11-side'
    const id = await create(uid)
    await turn(uid, id, 'hello, is anyone there?')
    const traveller = Object.values((await db().collection(`adventures/${id}/characters`).get()).docs.map((d) => d.data()))[0]!
    expect(traveller.name).toBe('Weary Traveller')

    // A scripted storyteller proposes a step that is already true: refused, with the reason in the function response.
    let refusal: Record<string, unknown> | null = null
    mock.queueText(
      MockGemini.toolCalls([{ name: 'propose_objective', args: { title: 'Say hello', description: 'Greet the traveller.', steps: [{ type: 'meet_character', character: traveller.id }] } }]),
      (r) => {
        refusal = responseOf(r)
        return MockGemini.textReply('')
      },
    )
    await turn(uid, id, 'what now?')
    expect(refusal).toMatchObject({ status: 'rejected' })
    expect(String(refusal!['reason'])).toMatch(/already true/)
    expect((await adventure(id)).objectives).toHaveLength(1)

    // The demo storyteller's side quest.
    await turn(uid, id, 'do you have any work for me?')
    let adv = await adventure(id)
    const side = adv.objectives.find((o) => o.kind === 'secondary')!
    expect(side).toMatchObject({ id: 'obj-2', title: 'The Lost Satchel', status: 'active', act: 1, giverCharacterId: traveller.id, reward: { gold: 5, item: null } })
    expect(side.steps[0]!.gates[0]).toMatchObject({ type: 'deliver_item', label: 'Bring the lost satchel to Weary Traveller', item: { name: 'Lost Satchel', id: null }, character: { id: traveller.id } })

    for (let i = 0; i < 6 && !(await adventure(id)).player.hotbar.some((it) => it?.name === 'Lost Satchel'); i++) await turn(uid, id, 'search the area')
    adv = await adventure(id)
    const satchel = adv.player.hotbar.find((it) => it?.name === 'Lost Satchel')!
    expect(satchel).toBeTruthy()
    // Bound now, and protected.
    expect((await action(uid, id, { kind: 'drop', itemId: satchel.id })).status).toBe('rejected')

    const gold = adv.player.gold
    await turn(uid, id, 'give the satchel to the traveller')
    adv = await adventure(id)
    expect(adv.objectives.find((o) => o.id === 'obj-2')).toMatchObject({ status: 'completed', closedTurn: adv.turn })
    expect(adv.player.gold).toBe(gold + 5)
    expect(adv.player.hotbar.some((it) => it?.id === satchel.id)).toBe(false)
    const last = (await log(id)).at(-1)!
    // Only obj-2's changes: the search takes a dice-dependent number of turns, so the engine may
    // place an overdue main-quest item on this same turn.
    expect(changesIn(last).filter((c) => c.startsWith('obj-2'))).toEqual(['obj-2 progress', 'obj-2 completed'])
    // The bookkeeping is not told as story; the hand-over is.
    expect(last.narration).not.toMatch(/Quest (step|complete)/)
  })

  it('a save from before M11 (no objectives field) loads and plays without quest gates', async () => {
    const uid = 'm11-old'
    const id = await create(uid)
    // A save that old also predates M13's pacing profile, fight log and places log.
    await db().doc(`adventures/${id}`).update({ objectives: FieldValue.delete(), pacingProfile: FieldValue.delete(), encounters: FieldValue.delete(), firstVisits: FieldValue.delete() })
    expect((await db().doc(`adventures/${id}`).get()).get('objectives')).toBeUndefined()
    expect((await adventure(id)).objectives).toEqual([])
    // "onward" only raises tension until the pacing allows the act change: no quest steps to work on.
    // (The save plays the old pacing; the forced act change bounds the loop either way.)
    for (let i = 0; i < LEGACY_PACING.acts[1].forceAfterTurns + 2 && (await adventure(id)).act === 1; i++) await turn(uid, id, 'onward')
    const adv = await adventure(id)
    expect(adv.act).toBe(2)
    expect(adv.player.hotbar.some((it) => it?.name === 'Old Map')).toBe(false)
    // Only the opening entry (written before the field was removed) mentions a quest.
    expect((await log(id)).slice(1).flatMap(changesIn)).toEqual([])
  })
})
