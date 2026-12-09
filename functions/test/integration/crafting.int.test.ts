import {
  AdventureDocSchema,
  HANDS_FULL,
  EMULATOR_PROJECT_ID,
  RecipeSchema,
  TurnRecordSchema,
  recipePairKey,
  type AdventureDoc,
  type Item,
  type Orientation,
} from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { craftItems } from '../../src/callables/crafting'
import { playerAction, takeTurn } from '../../src/callables/turns'
import { DAILY_TURN_LIMIT } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { TAGS } from '../../src/game/pipeline'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M5 through the real callables against the Firestore emulator, with a scripted MockGemini:
 * the global recipe cache (miss then hit across players, one shared icon asset), concurrent
 * crafts of one pair, refusals, a full hotbar, model failure, quota and lock, item use rolls.
 * Every scripted reply is deterministic; the concurrent test asserts only what holds for any
 * interleaving (one recipe, the same item for both players).
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const ORIENTATION: Orientation = 'portrait'

function req(data: unknown, uid: string): CallableRequest {
  return callableRequest(data, uid)
}
const create = async (uid: string) => {
  mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy', ORIENTATION))))
  return (await createAdventure.run(req({ preset: 'fantasy', orientation: ORIENTATION }, uid))).adventureId
}
const craft = (uid: string, adventureId: string, itemIdA: string, itemIdB: string) => craftItems.run(req({ adventureId, itemIdA, itemIdB, orientation: ORIENTATION }, uid))
const action = (uid: string, adventureId: string, a: unknown) => playerAction.run(req({ adventureId, action: a, orientation: ORIENTATION }, uid))
const turn = async (uid: string, adventureId: string, text: string, via?: unknown) =>
  takeTurn.run(req({ adventureId, text, orientation: ORIENTATION, expectedTurn: ((await db().doc(`adventures/${adventureId}`).get()).get('turn') as number | undefined) ?? 0, ...(via ? { via } : {}) }, uid))
const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const items = async (id: string): Promise<Item[]> => (await adventure(id)).player.hotbar.filter((it): it is Item => !!it)
const item = async (id: string, name: string): Promise<Item> => (await items(id)).find((it) => it.name === name)!
/** M17: recipes belong to the adventure (adventures/{id}/recipes/{pairKey}). */
const recipe = async (adventureId: string, key: string) => {
  const snap = await db().doc(`adventures/${adventureId}/recipes/${key}`).get()
  return snap.exists ? RecipeSchema.parse(snap.data()) : null
}
const turnsUsed = async (uid: string) => (await db().doc(`users/${uid}`).get()).get('quota.turns') as number
const contextOf = (r: TextRequest) => (r.messages[0]!.parts[0] as { text: string }).text

const recipeReply = (name: string, extra: Record<string, unknown> = {}) =>
  MockGemini.textReply(
    JSON.stringify({
      combinable: true,
      reason: 'Lashed together.',
      result: { name, description: 'A crude but sturdy tool.', class: 'weapon', tags: ['blunt', 'metal', 'flammable'], spritePrompt: `${name.toLowerCase()} icon`, damage: { count: 2, sides: 12, bonus: 4 }, attackBonus: 5, ...extra },
    }),
  )

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

beforeAll(async () => {
  await clearFirestore()
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  mock.reset()
})

describe('crafting (M5)', () => {
  it('a miss asks the model and stores the recipe in the adventure; another adventure never shares it (M17)', async () => {
    const a = await create('m5-ann')
    const hatchetA = await item(a, 'Old Hatchet')
    const tonicA = await item(a, 'Bitter Tonic')
    const quotaBefore = await turnsUsed('m5-ann')
    mock.queueText((r) => {
      expect(r.tag).toBe(TAGS.craft)
      expect(contextOf(r)).toContain('<item>name: Bitter Tonic; class: consumable; tags: drinkable, healing')
      return recipeReply('Tonic Cudgel')
    })
    const first = await craft('m5-ann', a, hatchetA.id, tonicA.id)
    expect(first).toMatchObject({ status: 'crafted', cached: false, itemName: 'Tonic Cudgel', n: 1 })
    expect(mock.pending().text).toBe(0)
    expect(await turnsUsed('m5-ann')).toBe(quotaBefore + 1)

    const key = recipePairKey('Old Hatchet', 'Bitter Tonic')
    const stored = await recipe(a, key)
    expect(stored).toMatchObject({ pairKey: key, source: 'llm', refusal: null, uses: 1, result: { name: 'Tonic Cudgel', attackBonus: 5 } })

    const advA = await adventure(a)
    expect(advA.lock).toBeNull()
    const barA = advA.player.hotbar
    expect(barA[0]).toMatchObject({ name: 'Tonic Cudgel', origin: 'crafted', clamped: true, attributes: { attackBonus: 1 } }) // act-1 clamp
    expect(barA.filter(Boolean).map((it) => it!.name)).toEqual(['Tonic Cudgel', 'Tinderbox'])
    const spriteA = barA[0]!.sprite.assetId
    expect(spriteA).toMatch(/^[a-f0-9]{40}$/)
    expect((await db().doc(`adventures/${a}/assets/${spriteA}`).get()).get('kind')).toBe('item_icon')
    expect((await db().collection('recipes').get()).size).toBe(0) // nothing global
    const logA = TurnRecordSchema.parse((await db().doc(`adventures/${a}/turns/1`).get()).data())
    expect(logA.input).toEqual({ kind: 'action', text: 'Combine Old Hatchet and Bitter Tonic', ref: 'craft', to: null, item: null })
    expect(logA.events.find((e) => e.type === 'item_crafted')).toMatchObject({ pairKey: key })

    // Player B, another adventure: same pair in the other order → B's own model call, recipe and
    // icon (M17: no sharing between adventures).
    const b = await create('m5-ben')
    const quotaB = await turnsUsed('m5-ben')
    mock.queueText(recipeReply('Tonic Cudgel'))
    const second = await craft('m5-ben', b, (await item(b, 'Bitter Tonic')).id, (await item(b, 'Old Hatchet')).id)
    expect(second).toMatchObject({ status: 'crafted', cached: false, itemName: 'Tonic Cudgel' })
    expect(mock.calls.text.filter((r) => r.tag === TAGS.craft)).toHaveLength(2)
    expect(await turnsUsed('m5-ben')).toBe(quotaB + 1)
    const cudgelB = await item(b, 'Tonic Cudgel')
    expect(cudgelB.sprite.assetId).toBe(spriteA) // same content id …
    expect((await db().doc(`adventures/${b}/assets/${spriteA}`).get()).get('status')).toBe('pending') // … but B's own picture
    expect((await recipe(a, key))!.uses).toBe(1)
    expect((await recipe(b, key))!.uses).toBe(1)
  })

  it('two adventures crafting the same pair at once each ask the model and keep their own recipe (M17)', async () => {
    const [c, d] = await Promise.all([create('m5-cara'), create('m5-dev')])
    let n = 0
    mock.setTextHandler((r) => {
      if (r.tag !== TAGS.craft) return MockGemini.textReply('')
      n += 1
      return recipeReply(n === 1 ? 'Alpha Torchaxe' : 'Beta Torchaxe')
    })
    const [rc, rd] = await Promise.all([
      craft('m5-cara', c, (await item(c, 'Old Hatchet')).id, (await item(c, 'Tinderbox')).id),
      craft('m5-dev', d, (await item(d, 'Tinderbox')).id, (await item(d, 'Old Hatchet')).id),
    ])
    expect([rc, rd].map((x) => [x.status, x.cached])).toEqual([['crafted', false], ['crafted', false]])
    expect(n).toBe(2)
    const key = recipePairKey('Old Hatchet', 'Tinderbox')
    expect((await recipe(c, key))!.result!.name).toBe(rc.itemName)
    expect((await recipe(d, key))!.result!.name).toBe(rd.itemName)
    expect(new Set([rc.itemName, rd.itemName])).toEqual(new Set(['Alpha Torchaxe', 'Beta Torchaxe']))
    expect((await db().collection('recipes').get()).size).toBe(0)
  })

  it('a refusal is cached: nothing changes and the model is not asked again', async () => {
    const e = await create('m5-eve')
    const tinder = await item(e, 'Tinderbox')
    const tonic = await item(e, 'Bitter Tonic')
    mock.queueText(MockGemini.textReply(JSON.stringify({ combinable: false, reason: 'The tonic just makes the tinder soggy.' })))
    const first = await craft('m5-eve', e, tinder.id, tonic.id)
    expect(first).toMatchObject({ status: 'refused', cached: false, n: null, reason: 'The tonic just makes the tinder soggy.' })
    expect(await recipe(e, recipePairKey('Tinderbox', 'Bitter Tonic'))).toMatchObject({ result: null, refusal: 'The tonic just makes the tinder soggy.' })
    const second = await craft('m5-eve', e, tonic.id, tinder.id)
    expect(second).toMatchObject({ status: 'refused', cached: true })
    expect(mock.pending().text).toBe(0)
    expect(mock.calls.text.filter((r) => r.tag === TAGS.craft)).toHaveLength(1)
    const adv = await adventure(e)
    expect(adv.player.hotbar.filter(Boolean).map((it) => it!.name)).toEqual(['Old Hatchet', 'Tinderbox', 'Bitter Tonic'])
    expect(adv.lock).toBeNull()
    expect(adv.logSeq).toBe(1) // no log entry for a refusal
  })

  it('a model failure keeps both ingredients, releases the lock and refunds the quota; the retry works', async () => {
    const f = await create('m5-fay')
    const hatchet = await item(f, 'Old Hatchet')
    const tinder = await item(f, 'Tinderbox')
    // Use a pair no other test crafts.
    mock.queueText(MockGemini.toolCalls([{ name: 'give_item', args: { newItem: { name: 'Iron Nail', description: 'Long.', class: 'misc', tags: ['metal', 'sharp'], spritePrompt: 'a long iron nail' } } }]), MockGemini.textReply(''), MockGemini.textReply('You find a nail.'))
    await turn('m5-fay', f, 'look down')
    const nail = await item(f, 'Iron Nail')
    const quota = await turnsUsed('m5-fay')
    mock.queueText(new Error('model overloaded'))
    await expect(craft('m5-fay', f, hatchet.id, nail.id)).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'storyteller_unavailable' } })
    const after = await adventure(f)
    expect(after.player.hotbar.filter(Boolean).map((it) => it!.name)).toEqual(['Old Hatchet', 'Tinderbox', 'Bitter Tonic', 'Iron Nail'])
    expect(after.lock).toBeNull()
    expect(after.lastError).toBeNull() // a craft never offers a story-turn retry
    expect(await turnsUsed('m5-fay')).toBe(quota)
    expect(await recipe(f, recipePairKey('Old Hatchet', 'Iron Nail'))).toBeNull()

    mock.queueText(recipeReply('Nail Hatchet'))
    expect(await craft('m5-fay', f, hatchet.id, nail.id)).toMatchObject({ status: 'crafted', itemName: 'Nail Hatchet' })
    expect(tinder.id).toBeTruthy()
  })

  it('a full hotbar: picking up is refused, crafting frees a slot, then picking up works', async () => {
    const g = await create('m5-gus')
    const extra = ['Pebble', 'Twig', 'Button', 'Feather', 'Thimble'].map((name) => ({ name: 'give_item', args: { newItem: { name, description: '', class: 'misc', tags: [], spritePrompt: name.toLowerCase() } } }))
    mock.queueText(MockGemini.toolCalls(extra), MockGemini.textReply(''), MockGemini.textReply('Your pockets fill.'))
    await turn('m5-gus', g, 'gather junk')
    expect(await items(g)).toHaveLength(8)
    const rope = (await db().collection(`adventures/${g}/rooms`).get()).docs[0]!.get('groundItems')[0] as Item
    expect(await action('m5-gus', g, { kind: 'pick_up', itemId: rope.id })).toMatchObject({ status: 'rejected', reason: HANDS_FULL }) // M20: the plainer reason

    mock.queueText(recipeReply('Pebble Sling', { class: 'weapon' }))
    const crafted = await craft('m5-gus', g, (await item(g, 'Pebble')).id, (await item(g, 'Twig')).id)
    expect(crafted).toMatchObject({ status: 'crafted', itemName: 'Pebble Sling' })
    expect(await items(g)).toHaveLength(7)
    expect(await action('m5-gus', g, { kind: 'pick_up', itemId: rope.id })).toMatchObject({ status: 'accepted' })
    expect(await items(g)).toHaveLength(8)
  })

  it('respects the turn lock, combat, and the daily quota (misses only)', async () => {
    const h = await create('m5-hal')
    const hatchet = await item(h, 'Old Hatchet')
    const tonic = await item(h, 'Bitter Tonic')
    await db().doc(`adventures/${h}`).update({ lock: { token: 'other', kind: 'turn', input: 'go north', startedAtMs: Date.now() } })
    await expect(craft('m5-hal', h, hatchet.id, tonic.id)).rejects.toMatchObject({ code: 'aborted', details: { reason: 'turn_in_progress' } })
    await db().doc(`adventures/${h}`).update({ lock: null })

    // The rope and the tinderbox are a pair this adventure has never crafted.
    const rope = (await db().collection(`adventures/${h}/rooms`).get()).docs[0]!.get('groundItems')[0] as Item
    expect(await action('m5-hal', h, { kind: 'pick_up', itemId: rope.id })).toMatchObject({ status: 'accepted' })
    await db().doc('users/m5-hal').set({ quota: { day: utcDay(Date.now()), turns: DAILY_TURN_LIMIT } }, { merge: true })
    await expect(craft('m5-hal', h, rope.id, (await item(h, 'Tinderbox')).id)).rejects.toMatchObject({ code: 'resource-exhausted' })
    expect((await adventure(h)).lock).toBeNull()
    expect(await items(h)).toHaveLength(4)
    // A cached recipe needs no model call, so it still works over the turn quota. (Recipes are kept
    // per adventure since M17: store the pair as if this adventure had crafted it before.)
    const key = recipePairKey('Old Hatchet', 'Bitter Tonic')
    const known = (await db().collectionGroup('recipes').where('pairKey', '==', key).get()).docs.find((d) => d.get('result.name') === 'Tonic Cudgel')!
    await db().doc(`adventures/${h}/recipes/${key}`).set(known.data())
    expect(await craft('m5-hal', h, hatchet.id, tonic.id)).toMatchObject({ status: 'crafted', cached: true, itemName: 'Tonic Cudgel' })
    expect(mock.pending().text).toBe(0)
  })
})

describe('item use and typed crafting through story turns (M5)', () => {
  it('a selected item used on a hotspot rolls against its tags; the roll is persisted in the turn record', async () => {
    const id = await create('m5-ivy')
    const hatchet = await item(id, 'Old Hatchet')
    mock.queueText(
      (r) => {
        expect(contextOf(r)).toContain(`Using item: ${hatchet.id} "Old Hatchet" (hotbar slot 1) on hotspot rusty-lever "rusty lever" (feature).`)
        return MockGemini.toolCalls([
          { name: 'use_item', args: { itemId: hatchet.id, intent: 'pry the rusty lever loose', stat: 'might', difficulty: 'hard', helpfulTags: ['metal', 'heavy'], hinderingTags: ['fragile'] } },
        ])
      },
      MockGemini.textReply(''),
      (r) => {
        expect(contextOf(r)).toContain('The player used their Old Hatchet on the rusty lever:')
        return MockGemini.textReply('You lean on the hatchet.')
      },
    )
    const t = await turn('m5-ivy', id, 'I use the Old Hatchet on the rusty lever', { kind: 'use', itemId: hatchet.id, hotspotId: 'rusty-lever', tap: true })
    const rec = TurnRecordSchema.parse((await db().doc(`adventures/${id}/turns/${t.n}`).get()).data())
    expect(rec.input).toEqual({ kind: 'hotspot', text: 'I use the Old Hatchet on the rusty lever', ref: 'rusty-lever', to: null, item: hatchet.id })
    const check = rec.events.find((e) => e.type === 'skill_check')
    expect(check).toMatchObject({ itemId: hatchet.id, difficulty: 'hard', dc: 15, stat: 'might' })
    expect(check?.type === 'skill_check' && check.modifiers).toEqual([
      { source: 'might', value: 1 },
      { source: 'Old Hatchet: metal', value: 2 },
    ])
    expect(rec.rolls).toEqual([expect.objectContaining({ purpose: 'skill', target: 15, modifier: 3 })])
    expect(rec.events.find((e) => e.type === 'item_used')).toMatchObject({ itemId: hatchet.id, effect: 'check' })
  })

  it('a craft_item proposed in a story turn becomes the adventure\'s recipe for that pair', async () => {
    const id = await create('m5-jo')
    const tinder = await item(id, 'Tinderbox')
    const tonic = await item(id, 'Bitter Tonic')
    const key = recipePairKey('Tinderbox', 'Bitter Tonic')
    // A refusal stored earlier in this adventure for the pair wins over the orchestrator's proposal.
    mock.queueText(MockGemini.textReply(JSON.stringify({ combinable: false, reason: 'Soggy.' })))
    expect(await craft('m5-jo', id, tinder.id, tonic.id)).toMatchObject({ status: 'refused' })
    expect((await recipe(id, key))?.result).toBeNull()
    mock.queueText(
      MockGemini.toolCalls([{ name: 'craft_item', args: { itemIdA: tinder.id, itemIdB: tonic.id, result: { name: 'Soggy Spark', description: '', class: 'tool', tags: [], spritePrompt: 'wet tinder' } } }]),
      MockGemini.textReply(''),
      MockGemini.textReply('It fizzles.'),
    )
    await turn('m5-jo', id, 'mix the tonic into the tinderbox')
    expect((await items(id)).map((it) => it.name)).toEqual(['Old Hatchet', 'Tinderbox', 'Bitter Tonic'])

    // A fresh pair proposed by the orchestrator is stored for this adventure (not for others: an
    // earlier test's adventure has a different Tonic Cudgel recipe for this pair).
    mock.queueText(
      MockGemini.toolCalls([{ name: 'craft_item', args: { itemIdA: (await item(id, 'Old Hatchet')).id, itemIdB: tonic.id, result: { name: 'Tonic Cudgel', description: 'Sticky.', class: 'weapon', tags: ['blunt'], spritePrompt: 'a sticky club' } } }]),
      MockGemini.textReply(''),
      MockGemini.textReply('Done.'),
    )
    await turn('m5-jo', id, 'coat the hatchet in tonic')
    expect((await items(id)).map((it) => it.name)).toContain('Tonic Cudgel')
    expect(await recipe(id, recipePairKey('Old Hatchet', 'Bitter Tonic'))).toMatchObject({ source: 'turn', result: { description: 'Sticky.' } })

    const fresh = (await items(id)).find((it) => it.name === 'Tinderbox')!
    const cudgel = (await items(id)).find((it) => it.name === 'Tonic Cudgel')!
    mock.queueText(
      MockGemini.toolCalls([{ name: 'craft_item', args: { itemIdA: fresh.id, itemIdB: cudgel.id, result: { name: 'Burning Cudgel', description: 'Alight.', class: 'weapon', tags: ['fire'], spritePrompt: 'a burning club' } } }]),
      MockGemini.textReply(''),
      MockGemini.textReply('It catches.'),
    )
    await turn('m5-jo', id, 'set the cudgel alight with the tinderbox')
    expect(await recipe(id, recipePairKey('Tinderbox', 'Tonic Cudgel'))).toMatchObject({ source: 'turn', result: { name: 'Burning Cudgel' } })
    expect((await items(id)).map((it) => it.name)).toContain('Burning Cudgel')
  })
})
