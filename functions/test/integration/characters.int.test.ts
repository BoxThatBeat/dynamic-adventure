import { CharacterSchema, EMULATOR_PROJECT_ID, HOTSPOT_BANDS, MEMORY, RoomSchema, TurnRecordSchema, type Character, type Orientation } from '@adventure/shared'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAdventure } from '../../src/callables/adventures'
import { takeTurn } from '../../src/callables/turns'
import { MODELS } from '../../src/config/models'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { TAGS } from '../../src/game/pipeline'
import { MockGemini, setGeminiProvider, type TextRequest } from '../../src/gemini'
import { callableRequest } from '../request'

/**
 * M4 through the real callables against the Firestore emulator, with a scripted MockGemini:
 * a character speaks, trust changes, the encounter is summarised into memory when the player
 * leaves and that memory reaches a later turn's context; hotspot taps go through the pipeline.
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
const turn = async (uid: string, adventureId: string, text: string, via?: unknown) =>
  takeTurn.run(req({ adventureId, text, orientation: ORIENTATION, expectedTurn: ((await db().doc(`adventures/${adventureId}`).get()).get('turn') as number | undefined) ?? 0, ...(via ? { via } : {}) }, uid))
const record = async (id: string, n: number | null) => TurnRecordSchema.parse((await db().doc(`adventures/${id}/turns/${n}`).get()).data())
const characterDoc = async (id: string, charId: string): Promise<Character> => CharacterSchema.parse((await db().doc(`adventures/${id}/characters/${charId}`).get()).data())
const contextOf = (r: TextRequest) => (r.messages[0]!.parts[0] as { text: string }).text
const responseOf = (r: TextRequest) => (r.messages.at(-1)!.parts[0] as { functionResponse: { response: Record<string, unknown> } }).functionResponse.response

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
}

describe('characters, dialogue and memory (M4)', () => {
  it('a character speaks, trust changes, memory is summarised on leaving and reaches a later turn', async () => {
    const uid = 'm4-memory'
    const id = await create(uid)
    let miraId = ''

    // Turn 1: Mira appears, speaks to the player and warms to them.
    mock.queueText(
      MockGemini.toolCalls([{ name: 'spawn_character', args: MIRA }]),
      (r) => {
        miraId = String(responseOf(r).characterId)
        return MockGemini.toolCalls([
          { name: 'speak', args: { characterId: miraId, line: 'Careful, the lanterns bite after dark.', emotion: 'wry' } },
          { name: 'adjust_trust', args: { characterId: miraId, delta: 15, reason: 'the player offered to help' } },
        ])
      },
      MockGemini.textReply(''),
      (r) => {
        // The narrator gets the line separately, not as an event to retell.
        expect(contextOf(r)).toContain('Spoken this turn (already shown to the player in speech bubbles; do not repeat word for word):\n- Mira (to the player, wry): "Careful, the lanterns bite after dark."')
        return MockGemini.textReply('A woman with a lamplighter\'s pole looks you over.')
      },
    )
    const t1 = await turn(uid, id, 'Hello? Can I help?')
    const r1 = await record(id, t1.n)
    const spoke = r1.events.find((e) => e.type === 'character_spoke')
    expect(spoke).toMatchObject({ characterId: miraId, name: 'Mira', line: 'Careful, the lanterns bite after dark.', to: 'player', toName: null, emotion: 'wry' })
    expect(r1.events.find((e) => e.type === 'trust_changed')).toMatchObject({ before: 10, after: 25, summary: 'Mira warms to you a lot (the player offered to help); Mira is now friendly.' })
    expect(r1.narration).not.toContain('Careful, the lanterns bite')
    let mira = await characterDoc(id, miraId)
    expect(mira.trust).toBe(25)
    expect(mira.notes).toHaveLength(1)
    expect(mira.memory).toBe('')

    // Turn 2: a reply addressed to Mira; the orchestrator is told so and sees trust effects and notes.
    mock.queueText(
      (r) => {
        const ctx = contextOf(r)
        expect(ctx).toContain(`Addressed to: ${miraId} "Mira"`)
        expect(ctx).toMatch(/trust 25 \(friendly\); tone: warm and open[^\n]*help: willing/)
        expect(ctx).toContain('recent encounters (not yet in memory): T1: player: "Hello? Can I help?"')
        return MockGemini.toolCalls([{ name: 'speak', args: { characterId: miraId, line: 'Then fetch me oil from the mill.' } }])
      },
      MockGemini.textReply(''),
      MockGemini.textReply('She points north.'),
    )
    const t2 = await turn(uid, id, 'What do you need?', { kind: 'reply', characterId: miraId })
    const r2 = await record(id, t2.n)
    expect(r2.input).toEqual({ kind: 'text', text: 'What do you need?', ref: null, to: miraId, item: null })
    expect((await characterDoc(id, miraId)).notes).toHaveLength(2)

    // Turn 3: the player leaves; one cheap summary call folds the notes into memory.
    mock.queueText(
      MockGemini.toolCalls([{ name: 'create_room', args: { fromExitId: 'north', name: 'Old Mill', description: 'Dusty.', backgroundPrompt: 'an old mill', exits: [] } }]),
      MockGemini.toolCalls([{ name: 'move', args: { exitId: 'north' } }]),
      MockGemini.textReply(''),
      MockGemini.textReply('You head for the mill.'),
      (r) => {
        expect(r.tag).toBe(TAGS.memory)
        expect(r.model).toBe(MODELS.textLite)
        expect(contextOf(r)).toContain('- T2: player: "What do you need?"; the player spoke to them directly; said "Then fetch me oil from the mill."')
        return MockGemini.textReply('The stranger offered to help and promised to fetch lamp oil from the mill for me.')
      },
    )
    const t3 = await turn(uid, id, 'go north')
    expect((await record(id, t3.n)).events.at(-1)).toMatchObject({ type: 'memory_updated', characterId: miraId })
    mira = await characterDoc(id, miraId)
    expect(mira).toMatchObject({ notes: [], memory: 'The stranger offered to help and promised to fetch lamp oil from the mill for me.' })
    expect(mira.memory.length).toBeLessThanOrEqual(MEMORY.maxChars)
    expect(mock.pending().text).toBe(0)

    // Turns 4-5: back at the gate the orchestrator sees what Mira remembers.
    mock.queueText(MockGemini.toolCalls([{ name: 'move', args: { exitId: 'south' } }]), MockGemini.textReply(''), MockGemini.textReply('Back at the gate.'))
    await turn(uid, id, 'go back')
    mock.queueText(
      (r) => {
        expect(contextOf(r)).toContain('remembers: The stranger offered to help and promised to fetch lamp oil from the mill for me.')
        return MockGemini.toolCalls([{ name: 'speak', args: { characterId: miraId, line: 'Well? Where is my oil?' } }])
      },
      MockGemini.textReply(''),
      MockGemini.textReply('Mira taps her foot.'),
    )
    const t5 = await turn(uid, id, 'Hello again, Mira', { kind: 'reply', characterId: miraId })
    expect((await record(id, t5.n)).events.find((e) => e.type === 'character_spoke')).toMatchObject({ line: 'Well? Where is my oil?' })
    expect(mock.pending().text).toBe(0)
  })

  it('hotspots: portrait positions in the visible band, a tap goes through the pipeline, a stale tap plays as text', async () => {
    const uid = 'm4-hotspot'
    const id = await create(uid)
    const rooms = (await db().collection(`adventures/${id}/rooms`).get()).docs.map((d) => RoomSchema.parse(d.data()))
    const lever = rooms[0]!.hotspots.find((h) => h.id === 'rusty-lever')!
    expect(lever.portrait.y + lever.portrait.h).toBeLessThanOrEqual(HOTSPOT_BANDS.portrait.bottom)
    expect(lever.landscape).not.toEqual(lever.portrait) // remapped estimate for the other orientation

    mock.queueText(
      (r) => {
        expect(contextOf(r)).toContain('Tapped hotspot: rusty-lever "rusty lever" (feature)')
        return MockGemini.toolCalls([{ name: 'skill_check', args: { intent: 'pull the rusty lever', stat: 'might', difficulty: 'easy' } }])
      },
      MockGemini.textReply(''),
      (r) => {
        expect(contextOf(r)).toContain('The player tapped "rusty lever" in the scene:')
        return MockGemini.textReply('You heave on the lever.')
      },
    )
    const t1 = await turn(uid, id, 'I examine the rusty lever', { kind: 'hotspot', hotspotId: 'rusty-lever' })
    const r1 = await record(id, t1.n)
    expect(r1.input).toEqual({ kind: 'hotspot', text: 'I examine the rusty lever', ref: 'rusty-lever', to: null, item: null })
    expect(r1.events.find((e) => e.type === 'skill_check')).toMatchObject({ intent: 'pull the rusty lever' })

    mock.queueText(
      (r) => {
        expect(contextOf(r)).not.toContain('Tapped hotspot')
        return MockGemini.textReply('')
      },
      MockGemini.textReply('Nothing there.'),
    )
    const t2 = await turn(uid, id, 'I examine the statue', { kind: 'hotspot', hotspotId: 'no-such-thing' })
    expect((await record(id, t2.n)).input).toEqual({ kind: 'text', text: 'I examine the statue', ref: null, to: null, item: null })
    expect(mock.pending().text).toBe(0)
  })

  it('M10: a tapped hotspot is stored as used on its room (exits never are); older rooms without the field read as none used', async () => {
    const uid = 'm10-hotspot'
    const id = await create(uid)
    const roomRef = async () => (await db().collection(`adventures/${id}/rooms`).get()).docs[0]!.ref
    // A save from before M10: the field is missing.
    const ref = await roomRef()
    const raw = (await ref.get()).data()!
    delete raw.usedHotspotIds
    await ref.set(raw)
    expect(RoomSchema.parse((await ref.get()).data()).usedHotspotIds).toEqual([])

    mock.queueText(MockGemini.textReply(''), MockGemini.textReply('You look the lever over.'))
    await turn(uid, id, 'I examine the rusty lever', { kind: 'hotspot', hotspotId: 'rusty-lever' })
    expect(RoomSchema.parse((await ref.get()).data()).usedHotspotIds).toEqual(['rusty-lever'])

    // Typed text and item use on a hotspot do not use it up; the context marks the used one.
    mock.queueText(
      (r) => {
        expect(contextOf(r)).toContain('rusty-lever "rusty lever" (feature) [already used]')
        expect(contextOf(r)).not.toContain('notice-board "notice board" (feature) [already used]')
        return MockGemini.textReply('')
      },
      MockGemini.textReply('The board is blank.'),
    )
    await turn(uid, id, 'read the notice board')
    expect(RoomSchema.parse((await ref.get()).data()).usedHotspotIds).toEqual(['rusty-lever'])

    // An exit hotspot stays: the way out is used again and again.
    mock.queueText(MockGemini.textReply(''), MockGemini.textReply('You stay put.'))
    await turn(uid, id, 'I go through the north path', { kind: 'hotspot', hotspotId: 'north-path' })
    expect(RoomSchema.parse((await ref.get()).data()).usedHotspotIds).toEqual(['rusty-lever'])
    expect(mock.pending().text).toBe(0)
  })
})
