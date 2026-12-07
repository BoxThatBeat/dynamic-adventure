import { TOOL_NAMES, assertFirestoreSafe, imageRequestsOf, type World } from '@adventure/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { demoWorld } from '../../test/fixtures'
import { MAX_TOOL_CALLS_PER_TURN, MAX_TOOL_ROUNDS } from '../config/limits'
import { MockGemini, type TextRequest } from '../gemini'
import { demoSetup } from './demoStoryteller'
import { StorytellerError, TAGS, actionNarration, generateSetup, runStoryTurn, storyRefusals } from './pipeline'

let mock: MockGemini
beforeEach(() => {
  mock = new MockGemini()
})

const turn = (world: World, input: string) => runStoryTurn(mock, { world, input, recent: [], orientation: 'portrait' })

const newRoomArgs = {
  fromExitId: 'north',
  name: 'Mossy Passage',
  description: 'Damp stones.',
  backgroundPrompt: 'a damp mossy passage',
  exits: [{ id: 'onward', label: 'Onward' }],
}

describe('runStoryTurn', () => {
  it('starts the turn, offers all engine tools, and narrates', async () => {
    mock.queueText(MockGemini.textReply(''), MockGemini.textReply('You look around.'))
    const world = demoWorld()
    const r = await turn(world, 'look around')
    expect(r.resolution.world.adventure.turn).toBe(1)
    expect(r.resolution.outcomes[0]!.name).toBe('start_turn')
    expect(r.narration).toBe('You look around.')
    expect(r.rounds).toBe(1)
    const [orch, narr] = mock.calls.text as [TextRequest, TextRequest]
    expect(orch.tag).toBe(TAGS.orchestrate)
    expect(orch.tools!.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort())
    expect(orch.messages[0]!.parts[0]).toMatchObject({ text: expect.stringContaining('<player_input>\nlook around\n</player_input>') })
    expect(narr.tag).toBe(TAGS.narrate)
    expect(narr.toolMode).toBe('none')
    expect(narr.tools).toBeUndefined()
    expect(world.adventure.turn).toBe(0) // input world untouched
  })

  it('chains calls across rounds using ids from function responses (create_room → move)', async () => {
    mock.queueText(
      MockGemini.toolCalls([{ name: 'create_room', args: newRoomArgs }]),
      (req) => {
        // Round 2 sees the model turn and a functionResponse carrying the new room id.
        const last = req.messages.at(-1)!
        const fr = last.parts[0] as { functionResponse: { id?: string; name: string; response: Record<string, unknown> } }
        expect(req.messages.at(-2)!.role).toBe('model')
        expect(fr.functionResponse).toMatchObject({ id: 'mock-call-0', name: 'create_room', response: { status: 'accepted', roomId: expect.stringMatching(/^room-/) } })
        return MockGemini.toolCalls([{ name: 'move', args: { exitId: 'north' } }])
      },
      MockGemini.textReply(''),
      MockGemini.textReply('You walk into a mossy passage.'),
    )
    const r = await turn(demoWorld(), 'go north')
    expect(r.rounds).toBe(3)
    const w = r.resolution.world
    expect(w.rooms[w.adventure.currentRoomId]!.name).toBe('Mossy Passage')
    expect(r.resolution.outcomes.map((o) => o.name)).toEqual(['start_turn', 'create_room', 'move'])
    expect(r.resolution.changed.rooms.length).toBe(2)
    expect(imageRequestsOf(r.resolution.events).some((q) => q.kind === 'background' && q.target.orientation === 'portrait')).toBe(true)
    // Narrator saw only resolved summaries.
    const narratorText = (mock.calls.text[3]!.messages[0]!.parts[0] as { text: string }).text
    expect(narratorText).toMatch(/goes north to Mossy Passage/)
    expect(narratorText).not.toMatch(/Paint|Draw icon/)
    expect(mock.pending().text).toBe(0)
    assertFirestoreSafe(w)
    assertFirestoreSafe(r.resolution.events)
  })

  it('stops after MAX_TOOL_ROUNDS even if the model keeps calling tools', async () => {
    mock.setTextHandler((req) =>
      req.tag === TAGS.narrate ? MockGemini.textReply('ok') : MockGemini.toolCalls([{ name: 'adjust_tension', args: { delta: 1, reason: 'drama' } }]),
    )
    const r = await turn(demoWorld(), 'wait')
    expect(r.rounds).toBe(MAX_TOOL_ROUNDS)
    expect(mock.calls.text.filter((c) => c.tag === TAGS.orchestrate)).toHaveLength(MAX_TOOL_ROUNDS)
  })

  it('caps tool calls per turn and answers the extra ones as rejected', async () => {
    const many = Array.from({ length: MAX_TOOL_CALLS_PER_TURN + 3 }, () => ({ name: 'adjust_tension', args: { delta: 1, reason: 'x' } }))
    mock.queueText(MockGemini.toolCalls(many), MockGemini.textReply('done'))
    const r = await turn(demoWorld(), 'wait')
    expect(r.droppedCalls).toBe(3)
    expect(r.resolution.outcomes).toHaveLength(1 + MAX_TOOL_CALLS_PER_TURN)
  })

  it('reports rule rejections back to the model and to the narrator as refusals', async () => {
    mock.queueText(
      MockGemini.toolCalls([{ name: 'move', args: { exitId: 'east' } }, { name: 'nonsense_tool', args: {} }]),
      (req) => {
        const parts = req.messages.at(-1)!.parts as { functionResponse: { response: Record<string, unknown> } }[]
        expect(parts[0]!.functionResponse.response.status).toBe('rejected')
        expect(parts[1]!.functionResponse.response).toMatchObject({ status: 'rejected', reason: expect.stringMatching(/unknown tool/) })
        return MockGemini.textReply('')
      },
      MockGemini.textReply('The door does not move.'),
    )
    const r = await turn(demoWorld(), 'go east')
    const refusals = storyRefusals(r.resolution.outcomes)
    expect(refusals).toHaveLength(1) // unknown_tool is not story-relevant
    expect((mock.calls.text[2]!.messages[0]!.parts[0] as { text: string }).text).toContain(refusals[0]!)
  })

  it('does not tell the narrator about a refusal the storyteller then fixed (move → create_room → move)', () => {
    const o = (index: number, name: string, status: 'accepted' | 'rejected', reason?: string) => ({ index, name, status, code: status === 'rejected' ? ('illegal_move' as const) : null, reason: reason ?? null, clamps: [], eventIndices: [] })
    expect(storyRefusals([o(1, 'move', 'rejected', 'exit "up" is unexplored'), o(2, 'create_room', 'accepted'), o(3, 'move', 'accepted')] as never)).toEqual([])
    expect(storyRefusals([o(1, 'move', 'rejected', 'the gate is locked'), o(2, 'speak', 'accepted')] as never)).toEqual(['the gate is locked'])
  })

  it('throws StorytellerError when the orchestrator call fails (caller persists nothing)', async () => {
    mock.queueText(new Error('503 overloaded'))
    await expect(turn(demoWorld(), 'look')).rejects.toBeInstanceOf(StorytellerError)
  })

  it('keeps earlier rounds when a later orchestrator round fails (slow model), and narrates them', async () => {
    mock.queueText(MockGemini.toolCalls([{ name: 'heal', args: { targetId: 'player', amount: 2, source: 'rest' } }]), new Error('Gemini call timed out'), MockGemini.textReply('You rest.'))
    const r = await turn(demoWorld(), 'rest')
    expect(r.resolution.outcomes.map((o) => o.name)).toContain('heal')
    expect(r.narration).toBe('You rest.')
    expect(r.rounds).toBe(1)
  })

  it('gives every model call a timeout inside the budget and skips later rounds when time is short', async () => {
    mock.queueText(MockGemini.toolCalls([{ name: 'heal', args: { targetId: 'player', amount: 2, source: 'rest' } }]), MockGemini.textReply('You rest.'))
    // Only 25 s left: round 1 runs (it must), round 2 would eat the narrator's reserve.
    const r = await runStoryTurn(mock, { world: demoWorld(), input: 'rest', recent: [], orientation: 'portrait', deadlineMs: Date.now() + 25_000 })
    expect(r.rounds).toBe(1)
    const [orch, narr] = mock.calls.text as [TextRequest, TextRequest]
    expect(orch.tag).toBe(TAGS.orchestrate)
    expect(orch.timeoutMs).toBeGreaterThanOrEqual(5_000)
    expect(narr.tag).toBe(TAGS.narrate)
    expect(narr.timeoutMs).toBeLessThanOrEqual(25_000)
  })

  it('falls back to event summaries when the narrator fails, keeping the resolved results', async () => {
    mock.queueText(MockGemini.toolCalls([{ name: 'heal', args: { targetId: 'player', amount: 2, source: 'rest' } }]), MockGemini.textReply(''), new Error('narrator down'))
    const r = await turn(demoWorld(), 'rest')
    expect(r.narratorFailed).toBe(true)
    // In story words: the fallback is prose the player reads, so no HP figures (M10).
    expect(r.narration).toBe('Traveller feels better thanks to rest.')
    expect(r.resolution.outcomes.map((o) => o.name)).toContain('heal')
  })

  it('direct-action narration comes from summaries or the rejection reason', () => {
    expect(actionNarration({ events: [], outcomes: [{ index: 0, name: 'drop', status: 'rejected', code: 'not_found', reason: 'no such item', clamps: [], eventIndices: [] }] })).toBe(
      "That didn't work: no such item.",
    )
  })
})

describe('generateSetup', () => {
  it('parses a JSON setup reply (code fences tolerated) and passes the JSON schema', async () => {
    mock.queueText(MockGemini.textReply('```json\n' + JSON.stringify(demoSetup('noir')) + '\n```'))
    const { setup, opening } = await generateSetup(mock, 'noir', 'a missing singer')
    expect(setup.title).toBe('Rain Over Pier Nine')
    expect(setup.outline).toHaveLength(3)
    expect(opening).toMatch(/^You stand/)
    const req = mock.calls.text[0]!
    expect(req.tag).toBe(TAGS.setup)
    expect(req.responseJsonSchema).toMatchObject({ type: 'object', properties: { title: expect.anything(), firstRoom: expect.anything(), opening: expect.anything() } })
    expect(JSON.stringify(req.responseJsonSchema)).not.toContain('$schema')
    expect((req.messages[0]!.parts[0] as { text: string }).text).toContain('<premise>\na missing singer\n</premise>')
  })

  it('retries once with the validation error, then gives up with StorytellerError', async () => {
    mock.queueText(MockGemini.textReply('not json'), MockGemini.textReply(JSON.stringify(demoSetup('scifi'))))
    await expect(generateSetup(mock, 'scifi', undefined)).resolves.toMatchObject({ setup: { title: 'Signal From Kepler Dock' } })
    expect((mock.calls.text[1]!.messages.at(-1)!.parts[0] as { text: string }).text).toMatch(/could not be used \(the reply was not valid JSON\)/)

    mock.reset().queueText(MockGemini.textReply('{}'), MockGemini.textReply('{"title": ""}'))
    await expect(generateSetup(mock, 'scifi', undefined)).rejects.toBeInstanceOf(StorytellerError)
  })

  it('starts without a main quest when only the quest is unusable twice', async () => {
    const bad = JSON.stringify({ ...demoSetup('noir'), objective: { nonsense: true } })
    mock.queueText(MockGemini.textReply(bad), MockGemini.textReply(bad))
    const { setup } = await generateSetup(mock, 'noir', undefined)
    expect(setup.title).toBe('Rain Over Pier Nine')
    expect(setup.objective).toBeUndefined()
  })
})
