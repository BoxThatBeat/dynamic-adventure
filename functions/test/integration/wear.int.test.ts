import { AdventureDocSchema, EMULATOR_PROJECT_ID, HANDS_FULL, TurnRecordSchema, effectiveStats, type AdventureDoc, type Orientation, type WearSlot } from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { demoTextHandler } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M22 through the real callables against the Firestore emulator: putting on and taking off are the
 * game's own (playerAction equip / unequip). No model call, no daily turn, the story turn counter
 * stays put, one code-written log line; the change is saved and read back. The demo storyteller
 * (MockGemini) only sets the scene: "wardrobe" hands out a Leather Cap and a Felt Hat (head) and a
 * Copper Ring (fingers, +2 max health).
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'
const req = (data: unknown, uid: string): CallableRequest => callableRequest(data, uid)

const create = async (uid: string) => (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
const turn = async (uid: string, adventureId: string, text: string) =>
  takeTurn.run(req({ adventureId, text, orientation: ORIENTATION, expectedTurn: (await adventure(adventureId)).turn }, uid))
const equip = (uid: string, adventureId: string, itemId: string) => playerAction.run(req({ adventureId, action: { kind: 'equip', itemId }, orientation: ORIENTATION }, uid))
const unequip = (uid: string, adventureId: string, slot: WearSlot) => playerAction.run(req({ adventureId, action: { kind: 'unequip', slot }, orientation: ORIENTATION }, uid))
const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const turnsUsed = async (uid: string) => ((await db().doc(`users/${uid}`).get()).get('quota.turns') as number | undefined) ?? 0
const entry = async (id: string, n: number) => TurnRecordSchema.parse((await db().doc(`adventures/${id}/turns/${n}`).get()).data())
const held = (adv: AdventureDoc, name: string) => adv.player.hotbar.find((it) => it?.name === name) ?? null

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

/** A fresh adventure with the wardrobe's three wearables in the hotbar (the one story turn this needs). */
async function dressed(uid: string) {
  const id = await create(uid)
  await turn(uid, id, 'I open the wardrobe and look for clothes')
  const adv = await adventure(id)
  for (const name of ['Leather Cap', 'Felt Hat', 'Copper Ring']) expect(held(adv, name)?.wear).toBeTruthy()
  return { id, adv }
}

beforeAll(async () => {
  await clearFirestore()
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
  mock.setTextHandler(demoTextHandler)
})

describe('wearing (M22)', () => {
  it('equip, swap and remove with code alone: no model call, no daily turn, the story turn stays put; saved; one log line each', async () => {
    const { id, adv: before } = await dressed('m22-wren')
    const quota = await turnsUsed('m22-wren')
    const textCalls = mock.calls.text.length
    const cap = held(before, 'Leather Cap')!
    const hat = held(before, 'Felt Hat')!
    const ring = held(before, 'Copper Ring')!

    const on = await equip('m22-wren', id, cap.id)
    expect(on).toMatchObject({ status: 'accepted', n: before.logSeq })
    let after = await adventure(id)
    expect(after.player.equipment?.head?.id).toBe(cap.id)
    expect(held(after, 'Leather Cap')).toBeNull()
    expect(after.turn).toBe(before.turn)
    expect(after.logSeq).toBe(before.logSeq + 1)
    expect(after.lock).toBeNull()
    expect(effectiveStats(after.player).armor).toBe(before.player.stats.armor + 1)
    const line = await entry(id, on.n!)
    expect(line.input).toMatchObject({ kind: 'action', text: 'Put on Leather Cap', ref: 'equip' })
    expect(line.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'item_worn', change: 'equipped', slot: 'head' }),
        expect.objectContaining({ type: 'player_changed', stat: 'armor', delta: 1, kind: 'equipment' }),
      ]),
    )

    // The hat swaps the cap back into the hotbar in the same step.
    const swap = await equip('m22-wren', id, hat.id)
    expect(swap).toMatchObject({ status: 'accepted' })
    after = await adventure(id)
    expect(after.player.equipment?.head?.id).toBe(hat.id)
    expect(held(after, 'Leather Cap')?.id).toBe(cap.id)

    // The ring raises max health; taking it off at full health brings health back down, announced.
    await equip('m22-wren', id, ring.id)
    await db().doc(`adventures/${id}`).update({ 'player.stats.hp': before.player.stats.maxHp + 2 })
    const off = await unequip('m22-wren', id, 'fingers')
    expect(off).toMatchObject({ status: 'accepted' })
    after = await adventure(id)
    expect(after.player.equipment?.fingers).toBeNull()
    expect(after.player.stats.hp).toBe(before.player.stats.maxHp)
    expect((await entry(id, off.n!)).events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'player_changed', stat: 'maxHp', delta: -2, kind: 'equipment' }),
        expect.objectContaining({ type: 'player_changed', stat: 'hp', delta: -2, kind: 'equipment' }),
      ]),
    )

    expect(after.turn).toBe(before.turn)
    expect(after.logSeq).toBe(before.logSeq + 4)
    expect(mock.calls.text.length).toBe(textCalls)
    expect(await turnsUsed('m22-wren')).toBe(quota)
  })

  it('refusals say why and write nothing: hands full, an empty slot, not wearable, a stranger’s save', async () => {
    const { id, adv } = await dressed('m22-yves')
    const cap = held(adv, 'Leather Cap')!
    await equip('m22-yves', id, cap.id)
    const textCalls = mock.calls.text.length

    // Fill the hotbar: the cap cannot come off.
    const unfilled = (await adventure(id)).player.hotbar
    const filled = unfilled.map((it, i) => it ?? { ...held(adv, 'Felt Hat')!, id: `item-9${i}-stone`, name: `Stone ${i}`, wear: undefined })
    await db().doc(`adventures/${id}`).update({ 'player.hotbar': JSON.parse(JSON.stringify(filled)) })
    let before = await adventure(id)
    const full = await unequip('m22-yves', id, 'head')
    expect(full).toMatchObject({ status: 'rejected', n: null })
    expect(full.narration).toContain(HANDS_FULL)
    expect(await adventure(id)).toEqual(before)

    await db().doc(`adventures/${id}`).update({ 'player.hotbar': JSON.parse(JSON.stringify(unfilled)) })
    before = await adventure(id)
    expect(await unequip('m22-yves', id, 'feet')).toMatchObject({ status: 'rejected', n: null })
    const sword = before.player.hotbar.find((it) => it && !it.wear)!
    const notWorn = await equip('m22-yves', id, sword.id)
    expect(notWorn).toMatchObject({ status: 'rejected', n: null })
    expect(notWorn.narration).toContain('is not something you can wear')
    expect(await adventure(id)).toEqual(before)

    await expect(unequip('m22-stranger', id, 'head')).rejects.toMatchObject({ code: 'permission-denied' })
    // Already worn: putting it on again is refused with the reason.
    expect((await equip('m22-yves', id, cap.id)).narration).toContain('is worn')
    expect(mock.calls.text.length).toBe(textCalls)
  })
})
