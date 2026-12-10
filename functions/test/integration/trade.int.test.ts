import { AdventureDocSchema, CharacterSchema, EMULATOR_PROJECT_ID, HANDS_FULL, TurnRecordSchema, buyPrice, sellPrice, type AdventureDoc, type Character, type Item, type Orientation } from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { tradeItem } from '../../src/callables/trade'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { demoTextHandler } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M21 through the real callables against the Firestore emulator: buying and selling are the
 * game's own. tradeItem runs the shared rules in one transaction: no model call, no daily turn, the
 * story turn counter stays put, one code-written log line. The demo storyteller (MockGemini) only
 * sets the scene: "trade" brings Pedlar Quill with Lamp Oil (value 6) and Travel Bread (value 4).
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'
const req = (data: unknown, uid: string): CallableRequest => callableRequest(data, uid)

const create = async (uid: string) => (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
const turn = async (uid: string, adventureId: string, text: string) =>
  takeTurn.run(req({ adventureId, text, orientation: ORIENTATION, expectedTurn: (await adventure(adventureId)).turn }, uid))
const trade = (uid: string, adventureId: string, kind: 'buy' | 'sell', traderId: string, itemId: string) =>
  tradeItem.run(req({ adventureId, action: { kind, traderId, itemId }, orientation: ORIENTATION }, uid))
const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const characters = async (id: string): Promise<Character[]> => (await db().collection(`adventures/${id}/characters`).get()).docs.map((d) => CharacterSchema.parse(d.data()))
const pedlar = async (id: string): Promise<Character> => (await characters(id)).find((c) => c.name === 'Pedlar Quill')!
const turnsUsed = async (uid: string) => ((await db().doc(`users/${uid}`).get()).get('quota.turns') as number | undefined) ?? 0
const entry = async (id: string, n: number) => TurnRecordSchema.parse((await db().doc(`adventures/${id}/turns/${n}`).get()).data())

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

/** A fresh adventure with Pedlar Quill in the room (the one story turn this needs). */
async function withPedlar(uid: string) {
  const id = await create(uid)
  await turn(uid, id, 'I look for someone to trade with')
  const p = await pedlar(id)
  expect(p.roomId).toBe((await adventure(id)).currentRoomId)
  return { id, pedlar: p }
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

describe('trading (M21)', () => {
  it('buys and sells with code alone: no model call, no daily turn, the story turn stays put; one log line each', async () => {
    const { id, pedlar: p } = await withPedlar('m21-tess')
    const oil = p.inventory.find((it) => it.name === 'Lamp Oil')!
    const before = await adventure(id)
    const quota = await turnsUsed('m21-tess')
    const textCalls = mock.calls.text.length
    const cost = buyPrice(oil.attributes.value, p.trust)

    const bought = await trade('m21-tess', id, 'buy', p.id, oil.id)
    expect(bought).toMatchObject({ status: 'accepted', n: before.logSeq })
    let after = await adventure(id)
    expect(after.player.gold).toBe(before.player.gold - cost)
    expect(after.turn).toBe(before.turn)
    expect(after.logSeq).toBe(before.logSeq + 1)
    expect(after.lock).toBeNull()
    const slot = after.player.hotbar.findIndex((it) => it?.id === oil.id)
    expect(slot).toBeGreaterThanOrEqual(0)
    expect((await pedlar(id)).inventory.map((it) => it.id)).not.toContain(oil.id)
    const line = await entry(id, bought.n!)
    expect(line.input).toMatchObject({ kind: 'action', text: 'Buy Lamp Oil from Pedlar Quill', ref: 'buy' })
    expect(line.narration).toBe(`You buy Lamp Oil from Pedlar Quill for ${cost} gold.`)
    // The usual notices: gold (through changeGold, M12) and the item received.
    expect(line.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'player_changed', stat: 'gold', delta: -cost }), expect.objectContaining({ type: 'item_received', item: expect.objectContaining({ id: oil.id }) })]))

    const pay = sellPrice(oil.attributes.value, p.trust)
    const sold = await trade('m21-tess', id, 'sell', p.id, oil.id)
    expect(sold).toMatchObject({ status: 'accepted', n: before.logSeq + 1 })
    after = await adventure(id)
    expect(after.logSeq).toBe(before.logSeq + 2)
    expect(after.player.gold).toBe(before.player.gold - cost + pay)
    expect(pay).toBeLessThan(cost) // no money loop
    expect(after.turn).toBe(before.turn)
    expect(after.player.hotbar.some((it) => it?.id === oil.id)).toBe(false)
    // Sold goods join the trader's stock (and could be bought back at the buy price).
    expect((await pedlar(id)).inventory.map((it) => it.id)).toContain(oil.id)
    const sale = await entry(id, sold.n!)
    expect(sale.narration).toBe(`You sell Lamp Oil to Pedlar Quill for ${pay} gold.`)
    expect(sale.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'player_changed', stat: 'gold', delta: pay }), expect.objectContaining({ type: 'item_removed', cause: 'sold' })]))
    // The hotbar has no gap where the oil was.
    const bar = after.player.hotbar
    const firstEmpty = bar.indexOf(null)
    expect(bar.slice(firstEmpty === -1 ? bar.length : firstEmpty).every((it) => it === null)).toBe(true)

    expect(mock.calls.text.length).toBe(textCalls)
    expect(await turnsUsed('m21-tess')).toBe(quota)
  })

  it('refusals say why and write nothing: not enough gold, hands full, a quest item, a non-trader, a stranger’s save', async () => {
    const { id, pedlar: p } = await withPedlar('m21-ugo')
    const oil = p.inventory.find((it) => it.name === 'Lamp Oil')!
    const textCalls = mock.calls.text.length

    await db().doc(`adventures/${id}`).update({ 'player.gold': 2 })
    let before = await adventure(id)
    const poor = await trade('m21-ugo', id, 'buy', p.id, oil.id)
    expect(poor).toMatchObject({ status: 'rejected', n: null })
    expect(poor.narration).toContain(`not enough gold: Lamp Oil costs ${buyPrice(6, p.trust)} and you have 2`)
    expect(await adventure(id)).toEqual(before)

    // Hands full: every slot taken.
    const filler = (i: number): Item => ({ ...before.player.hotbar.find((it): it is Item => !!it)!, id: `item-90${i}-stone`, name: `Stone ${i}` })
    await db().doc(`adventures/${id}`).update({ 'player.gold': 50, 'player.hotbar': Array.from({ length: before.player.hotbar.length }, (_, i) => before.player.hotbar[i] ?? filler(i)) })
    before = await adventure(id)
    const full = await trade('m21-ugo', id, 'buy', p.id, oil.id)
    expect(full).toMatchObject({ status: 'rejected', n: null })
    expect(full.narration).toContain(HANDS_FULL)
    expect(await adventure(id)).toEqual(before)

    // A quest item cannot be sold.
    const questItem = before.player.hotbar[0]!
    await db().doc(`adventures/${id}`).update({
      objectives: [
        ...before.objectives,
        {
          id: 'obj-9-keep',
          kind: 'secondary',
          title: 'Keep it safe',
          description: '',
          status: 'active',
          act: 1,
          steps: [
            {
              act: 1,
              completedTurn: null,
              gates: [{ id: 'g1', type: 'has_item', label: 'Keep it', item: { kind: 'item', name: questItem.name, id: questItem.id }, room: null, character: null, level: null, state: 'open', doneTurn: null }],
            },
          ],
          reward: null,
          giverCharacterId: null,
          failConditions: [],
          closedReason: null,
          createdTurn: 0,
          lastProgressTurn: 0,
          closedTurn: null,
        },
      ],
    })
    before = await adventure(id)
    const quest = await trade('m21-ugo', id, 'sell', p.id, questItem.id)
    expect(quest).toMatchObject({ status: 'rejected', n: null })
    expect(quest.narration).toContain(`${questItem.name} is needed for the quest "Keep it safe"; it cannot be sold`)
    expect(await adventure(id)).toEqual(before)

    // Someone who is not a trader, or nobody at all.
    await expect(trade('m21-ugo', id, 'buy', 'char-404-nobody', oil.id)).resolves.toMatchObject({ status: 'rejected', reason: expect.stringContaining('nobody here by that name') })
    // Another player cannot trade in this save.
    await expect(trade('m21-mallory', id, 'buy', p.id, oil.id)).rejects.toMatchObject({ code: 'permission-denied' })
    // Junk input is refused before anything is read.
    await expect(tradeItem.run(req({ adventureId: id, action: { kind: 'buy', traderId: p.id, itemId: oil.id, price: 0 }, orientation: ORIENTATION }, 'm21-ugo'))).rejects.toMatchObject({ code: 'invalid-argument' })
    expect(await adventure(id)).toEqual(before)
    expect(mock.calls.text.length).toBe(textCalls)
  })

  it('waits for the turn lock, and playerAction does not accept buy or sell', async () => {
    const { id, pedlar: p } = await withPedlar('m21-vic')
    const oil = p.inventory.find((it) => it.name === 'Lamp Oil')!
    await db().doc(`adventures/${id}`).update({ lock: { token: 'other', kind: 'turn', input: 'go north', startedAtMs: Date.now() } })
    await expect(trade('m21-vic', id, 'buy', p.id, oil.id)).rejects.toMatchObject({ code: 'aborted' })
    await db().doc(`adventures/${id}`).update({ lock: null })
    await expect(playerAction.run(req({ adventureId: id, action: { kind: 'buy', traderId: p.id, itemId: oil.id }, orientation: ORIENTATION }, 'm21-vic'))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(trade('m21-vic', id, 'buy', p.id, oil.id)).resolves.toMatchObject({ status: 'accepted' })
  })

  it('a typed "buy" is a story turn that moves no gold and no goods: the trader points at the trade panel', async () => {
    const { id, pedlar: p } = await withPedlar('m21-wil')
    const before = await adventure(id)
    const res = await turn('m21-wil', id, 'I buy the lamp oil')
    const after = await adventure(id)
    expect(after.turn).toBe(before.turn + 1)
    expect(after.player.gold).toBe(before.player.gold)
    expect(after.player.hotbar).toEqual(before.player.hotbar)
    expect((await pedlar(id)).inventory).toEqual(p.inventory)
    expect(res.n).not.toBeNull()
    const said = await entry(id, res.n!)
    expect(JSON.stringify(said.events)).toContain('Have a look at what I have laid out')
  })
})
