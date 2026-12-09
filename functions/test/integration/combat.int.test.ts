import {
  AdventureDocSchema,
  AssetDocSchema,
  CharacterSchema,
  EMULATOR_PROJECT_ID,
  MAX_DEATHS,
  MAX_DRAWN_SCARS_PER_ROOM,
  RoomSchema,
  TurnRecordSchema,
  seedRng,
  type AdventureDoc,
  type AssetDoc,
  type Character,
  type Orientation,
  type TurnRecord,
} from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { ensureOrientation, playerAction, takeTurn } from '../../src/callables/turns'
import { db } from '../../src/firebase'
import { installDemoStoryteller } from '../../src/game/demoStoryteller'
import { TAGS } from '../../src/game/pipeline'
import { utcDay } from '../../src/game/quota'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import { firebaseAssetStore } from '../../src/images/storage'
import { callableRequest } from '../request'
import { drainAssets } from './media'

/**
 * M6 through the real callables against the Firestore and Storage emulators, played with the
 * deterministic demo storyteller (the same one the emulator uses). Every adventure gets a fixed
 * RNG seed right after creation, so fights resolve identically on every run; loops are bounded
 * and assertions do not depend on how many rounds a fight takes.
 */

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST
if (!firestoreHost || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) throw new Error('emulators not running: use `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const PORTRAIT: Orientation = 'portrait'

function req(data: unknown, uid: string): CallableRequest {
  return callableRequest(data, uid)
}

async function create(uid: string, seed: string): Promise<string> {
  const { adventureId } = await createAdventure.run(req({ preset: 'fantasy', orientation: PORTRAIT }, uid))
  await db().doc(`adventures/${adventureId}`).update({ rng: seedRng(seed) })
  return adventureId
}
const turn = async (uid: string, id: string, text: string, orientation: Orientation = PORTRAIT) =>
  takeTurn.run(req({ adventureId: id, text, orientation, expectedTurn: (await adventure(id)).turn }, uid))
const action = (uid: string, id: string, a: unknown) => playerAction.run(req({ adventureId: id, action: a, orientation: PORTRAIT }, uid))
const orient = (uid: string, id: string, orientation: Orientation) => ensureOrientation.run(req({ adventureId: id, orientation }, uid))

const adventure = async (id: string): Promise<AdventureDoc> => AdventureDocSchema.parse((await db().doc(`adventures/${id}`).get()).data())
const room = async (id: string, roomId?: string) => {
  const rid = roomId ?? (await adventure(id)).currentRoomId
  return RoomSchema.parse((await db().doc(`adventures/${id}/rooms/${rid}`).get()).data())
}
const characters = async (id: string): Promise<Character[]> =>
  (await db().collection(`adventures/${id}/characters`).get()).docs.map((d) => CharacterSchema.parse(d.data())).sort((a, b) => a.id.localeCompare(b.id))
const log = async (id: string): Promise<TurnRecord[]> =>
  (await db().collection(`adventures/${id}/turns`).orderBy('n').get()).docs.map((d) => TurnRecordSchema.parse(d.data()))
const asset = async (id: string, assetId: string): Promise<AssetDoc> => AssetDocSchema.parse((await db().doc(`adventures/${id}/assets/${assetId}`).get()).data())
const assetCount = async () => (await db().collectionGroup('assets').count().get()).data().count
async function imageQuota(uid: string): Promise<number> {
  const images = (await db().doc(`users/${uid}`).get()).get('quota.images') as { day: string; count: number } | undefined
  return images?.day === utcDay(Date.now()) ? images.count : 0
}

/** Run the generation trigger body for every pending asset until none are left (fixed order). */
async function drain(): Promise<void> {
  await drainAssets(() => ({ gemini: mock, store: firebaseAssetStore(), now: Date.now }))
}

/** Repeat a combat button until the fight is over (bounded). Returns the log entries it wrote. */
async function fightWith(uid: string, id: string, next: (adv: AdventureDoc) => unknown, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    const adv = await adventure(id)
    if (!adv.combat || adv.status !== 'active') return
    const res = await action(uid, id, next(adv))
    if (res.status === 'rejected') throw new Error(`combat action rejected: ${res.reason}`)
  }
  throw new Error('the fight did not end')
}

const weaponOf = (adv: AdventureDoc) => adv.player.hotbar.find((it) => it?.class === 'weapon')!.id
const eventsOf = (records: TurnRecord[]) => records.flatMap((r) => r.events)

beforeAll(async () => {
  const res = await fetch(`http://${firestoreHost}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear Firestore: ${res.status}`)
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))
beforeEach(() => {
  installDemoStoryteller(mock.reset())
})

describe('combat (M6)', () => {
  it('a full fight to victory: rolls in the log, the enemy falls where it stood, loot drops and can be picked up', async () => {
    const uid = 'm6-win'
    const id = await create(uid, 'victory-1')
    await turn(uid, id, 'attack') // demo: a Shadow Lurker appears and the player strikes first
    const [lurker] = await characters(id)
    expect(lurker).toMatchObject({ name: 'Shadow Lurker', hostile: true })
    expect((await adventure(id)).combat).not.toBeNull()

    await fightWith(uid, id, (adv) => ({ kind: 'combat_attack', targetId: lurker!.id, itemId: weaponOf(adv) }))
    const adv = await adventure(id)
    expect(adv.combat).toBeNull()
    expect(adv.player.stats.hp).toBeGreaterThan(0)
    const fallen = (await characters(id)).find((c) => c.id === lurker!.id)!
    expect(fallen).toMatchObject({ status: 'defeated', slotId: lurker!.slotId })
    const here = await room(id)
    expect(here.slots.find((s) => s.id === lurker!.slotId)!.characterId).toBeNull()
    const fang = here.groundItems.find((it) => it.name === 'Lurker Fang')!
    expect(fang).toMatchObject({ origin: 'loot' })

    const records = await log(id)
    const actions = records.filter((r) => r.input.kind === 'action')
    expect(actions.length).toBeGreaterThan(0)
    expect(actions.every((r) => r.input.ref === 'combat_attack')).toBe(true)
    const attacks = eventsOf(records).filter((e) => e.type === 'attack')
    expect(attacks.some((a) => a.type === 'attack' && a.attackerId === 'player' && a.hit && a.damageRoll !== null)).toBe(true)
    expect(attacks.every((a) => a.type === 'attack' && a.roll.purpose === 'attack' && a.roll.target === a.defense)).toBe(true)
    expect(eventsOf(records).some((e) => e.type === 'character_defeated' && e.droppedItemIds.includes(fang.id))).toBe(true)
    expect(eventsOf(records).some((e) => e.type === 'combat_ended' && e.outcome === 'victory')).toBe(true)

    expect((await action(uid, id, { kind: 'pick_up', itemId: fang.id })).status).toBe('accepted')
    expect((await adventure(id)).player.hotbar.some((it) => it?.id === fang.id)).toBe(true)
  })

  it('dying wakes the player in the room they came from (M20; enemies heal), walking back in restarts the fight, and the last death ends the adventure in defeat', async () => {
    const uid = 'm6-death'
    const id = await create(uid, 'death-1')
    const start = (await adventure(id)).currentRoomId
    await turn(uid, id, 'go north')
    const checkpoint = (await adventure(id)).checkpoint!
    expect(checkpoint.roomId).toBe((await adventure(id)).currentRoomId)
    await turn(uid, id, 'challenge the champion') // ambush at the act-1 caps
    const [champion] = await characters(id)
    expect((await adventure(id)).combat?.enemyIds).toEqual([champion!.id])
    // Fragile hero: one good hit ends it.
    await db().doc(`adventures/${id}`).update({ 'player.stats.hp': 1 })

    await fightWith(uid, id, () => ({ kind: 'combat_defend' }))
    const after = await adventure(id)
    // M20: not where they fell, but where they came from (the champion is not there: no fight).
    expect(checkpoint.previousRoomId).toBe(start)
    expect(after).toMatchObject({ status: 'active', combat: null, currentRoomId: start, previousRoomId: null })
    expect(after.player.deaths).toBe(1)
    expect(after.player.stats.hp).toBe(Math.min(after.player.stats.maxHp, Math.max(checkpoint.playerHp, Math.ceil(after.player.stats.maxHp / 2))))
    const healed = (await characters(id)).find((c) => c.id === champion!.id)!
    expect(healed).toMatchObject({ status: 'active', hostile: true })
    expect(healed.stats.hp).toBe(healed.stats.maxHp)
    const last = (await log(id)).at(-1)!
    expect(last.events.map((e) => e.type)).toEqual(expect.arrayContaining(['player_died', 'combat_ended', 'checkpoint_restored']))
    expect(last.events.find((e) => e.type === 'player_died')).toMatchObject({ deaths: 1, livesLeft: MAX_DEATHS - 1 })

    // The final death: the adventure ends as a defeat and accepts no more actions.
    // Walking back in to the champion starts the fight at once (M20).
    await db().doc(`adventures/${id}`).update({ 'player.deaths': MAX_DEATHS - 1, 'player.stats.hp': 1 })
    await turn(uid, id, 'go north')
    expect((await adventure(id)).combat?.enemyIds).toEqual([champion!.id])
    await fightWith(uid, id, () => ({ kind: 'combat_defend' }))
    const over = await adventure(id)
    expect(over).toMatchObject({ status: 'ended', combat: null, ending: { outcome: 'defeat' } })
    expect((await log(id)).at(-1)!.events.some((e) => e.type === 'adventure_ended' && e.outcome === 'defeat')).toBe(true)
    await expect(action(uid, id, { kind: 'combat_defend' })).rejects.toMatchObject({ code: 'failed-precondition' })
  })

  it('fleeing goes back to the previous room and ends the fight', async () => {
    const uid = 'm6-flee'
    const id = await create(uid, 'flee-1')
    const start = (await adventure(id)).currentRoomId
    await turn(uid, id, 'go north')
    await turn(uid, id, 'attack')
    expect((await adventure(id)).combat).not.toBeNull()
    await fightWith(uid, id, () => ({ kind: 'combat_flee' }))
    const adv = await adventure(id)
    expect(adv).toMatchObject({ combat: null, currentRoomId: start })
    const events = eventsOf(await log(id))
    expect(events.some((e) => e.type === 'flee_attempt' && e.success && e.toRoomId === start)).toBe(true)
    expect(events.some((e) => e.type === 'combat_ended' && e.outcome === 'fled')).toBe(true)
  })

  it('typed combat actions work, and a typed turn with none passes the turn to the enemies', async () => {
    const uid = 'm6-typed'
    const id = await create(uid, 'typed-1')
    await turn(uid, id, 'challenge the champion')
    await turn(uid, id, 'I defend myself')
    expect((await log(id)).at(-1)!.events.some((e) => e.type === 'defended')).toBe(true)
    await turn(uid, id, 'I admire the sky')
    const last = (await log(id)).at(-1)!
    expect(last.events.some((e) => e.type === 'combat_passed')).toBe(true)
    expect(last.events.some((e) => e.type === 'attack' && e.targetId === 'player')).toBe(true)
  })
})

describe('appearance variants (M6)', () => {
  it('an appearance edit is a child of the base sprite, generated once and reused from the cache', async () => {
    const id = await create('m6-look-a', 'look-a')
    await turn('m6-look-a', id, 'hello') // a traveller appears
    const [traveller] = await characters(id)
    const baseId = traveller!.sprite.assetId!
    await turn('m6-look-a', id, 'give them some armour')
    const changed = (await characters(id))[0]!
    expect(changed.sprite.activeVariant).toBe('armoured')
    const variantId = changed.sprite.variants[0]!.assetId!
    expect(await asset(id, variantId)).toMatchObject({ kind: 'sprite_variant', parentId: baseId, transparent: true, status: 'pending' })
    await drain()
    expect(mock.calls.edit.filter((c) => /breastplate/.test(c.prompt))).toHaveLength(1)
    expect((await asset(id, variantId)).status).toBe('ready')

    // M17: another player's adventure never shares pictures: the same change there is its own
    // copy (same content id), generated and charged there.
    const other = await create('m6-look-b', 'look-b')
    await drain()
    await turn('m6-look-b', other, 'hello')
    const charged = await imageQuota('m6-look-b')
    await turn('m6-look-b', other, 'give them some armour')
    const theirs = (await characters(other))[0]!
    expect(theirs.sprite.assetId).toBe(baseId)
    expect(theirs.sprite.variants[0]!.assetId).toBe(variantId)
    expect((await asset(other, variantId)).status).toBe('pending')
    expect(await imageQuota('m6-look-b')).toBe(charged + 1)
    await drain()

    // Within one adventure the picture is reused: switching back to the base look and wearing the
    // armour again are free.
    const before = await assetCount()
    const edits = mock.calls.edit.length
    await turn('m6-look-b', other, 'unmask the traveller')
    expect((await characters(other))[0]!.sprite.activeVariant).toBeNull()
    await turn('m6-look-b', other, 'give them some armour')
    const again = (await characters(other))[0]!.sprite
    expect(again.variants.find((v) => v.key === again.activeVariant)?.assetId).toBe(variantId) // the same picture
    expect(await assetCount()).toBe(before)
    expect(await imageQuota('m6-look-b')).toBe(charged + 1)
    await drain()
    expect(mock.calls.edit.length).toBe(edits)
  })
})

describe('scarred world (M6)', () => {
  it('two scars persist when the player leaves and returns; the other orientation replays both in order', async () => {
    const uid = 'm6-scars'
    const id = await create(uid, 'scars-1')
    const roomId = (await adventure(id)).currentRoomId
    await turn(uid, id, 'burn the gate')
    await turn(uid, id, 'smash the wall')
    await drain()
    const scarred = await room(id)
    expect(scarred.background.scars.map((s) => s.description)).toEqual(['The walls are scorched black by fire', 'Part of the structure has collapsed into rubble'])
    const portrait = scarred.background.variants.portrait!
    const chain = [portrait.assetId!, ...portrait.scars.map((s) => s.assetId!)]
    const docs = await Promise.all(chain.map((a) => asset(id, a)))
    expect(docs.map((d) => [d.kind, d.status])).toEqual([
      ['background', 'ready'],
      ['room_scar', 'ready'],
      ['room_scar', 'ready'],
    ])
    expect(docs[1]!.parentId).toBe(docs[0]!.id)
    expect(docs[2]!.parentId).toBe(docs[1]!.id)

    await turn(uid, id, 'go north')
    expect((await adventure(id)).currentRoomId).not.toBe(roomId)
    await turn(uid, id, 'go back')
    expect((await adventure(id)).currentRoomId).toBe(roomId)
    const returned = await room(id)
    expect(returned.background).toEqual(scarred.background) // nothing redrawn, nothing lost

    // The story keeps seeing the changes.
    await turn(uid, id, 'look around')
    const context = JSON.stringify(mock.calls.text.filter((r) => r.tag === TAGS.orchestrate).at(-1)!.messages[0])
    expect(context).toContain('Lasting changes: The walls are scorched black by fire; Part of the structure has collapsed into rubble')

    mock.reset()
    expect(await orient(uid, id, 'landscape')).toEqual({ changed: true })
    const land = (await room(id)).background.variants.landscape!
    const landChain = [land.assetId!, ...land.scars.map((s) => s.assetId!)]
    const landDocs = await Promise.all(landChain.map((a) => asset(id, a)))
    expect(landDocs.map((d) => [d.kind, d.aspectRatio])).toEqual([
      ['background', '16:9'],
      ['room_scar', '16:9'],
      ['room_scar', '16:9'],
    ])
    expect(landDocs[1]!.parentId).toBe(landDocs[0]!.id)
    expect(landDocs[2]!.parentId).toBe(landDocs[1]!.id)
    await drain()
    expect(mock.calls.edit.map((c) => (/scorch/.test(c.prompt) ? 'fire' : /collapsed/.test(c.prompt) ? 'collapse' : '?'))).toEqual(['fire', 'collapse'])
    expect((await Promise.all(landChain.map((a) => asset(id, a)))).every((d) => d.status === 'ready')).toBe(true)
  })

  it('past the per-room cap a scar is kept as text only: no edit, but the story sees it', async () => {
    const uid = 'm6-scar-cap'
    const id = await create(uid, 'scar-cap-1')
    for (const input of ['burn it', 'smash it', 'flood it']) await turn(uid, id, input)
    const before = await assetCount()
    const quota = await imageQuota(uid)
    await turn(uid, id, 'burn it all again')
    const r = await room(id)
    expect(r.background.scars).toHaveLength(MAX_DRAWN_SCARS_PER_ROOM + 1)
    expect(r.background.scars.at(-1)).toMatchObject({ description: 'Thorny vines have overgrown everything', drawn: false })
    expect(r.background.variants.portrait!.scars).toHaveLength(MAX_DRAWN_SCARS_PER_ROOM)
    expect(await assetCount()).toBe(before)
    expect(await imageQuota(uid)).toBe(quota)
    const last = (await log(id)).at(-1)!
    expect(last.events.find((e) => e.type === 'room_scarred')).toMatchObject({ drawn: false })
    expect(last.outcomes.find((o) => o.name === 'scar_room')).toMatchObject({ status: 'clamped' })

    await turn(uid, id, 'look around')
    const context = JSON.stringify(mock.calls.text.filter((t) => t.tag === TAGS.orchestrate).at(-1)!.messages[0])
    expect(context).toContain('Thorny vines have overgrown everything')
    expect(context).toContain('Room picture edits left (scar_room): 0')
  })
})
