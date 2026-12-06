import {
  AdventureSetupSchema,
  MEMORY,
  applyToolCalls,
  attitudeOf,
  memoryDue,
  noteEncounters,
  mergeResolutions,
  outcomeToFunctionResponse,
  simplifyJsonSchema,
  startTurn,
  toolDeclarations,
  truncate,
  type AdventureSetup,
  type CallOutcome,
  type Character,
  type Orientation,
  type Preset,
  type RawToolCall,
  type Resolution,
  type TurnRecord,
  type TurnVia,
  type World,
} from '@adventure/shared'
import { z } from 'zod'
import { MAX_NARRATION_CHARS, MAX_TOOL_CALLS_PER_TURN, MAX_TOOL_ROUNDS } from '../config/limits'
import { MODELS } from '../config/models'
import type { GeminiProvider, Message, Part, TextRequest, TextResponse } from '../gemini'
import { buildNarratorContext, buildTurnContext, fallbackNarration, resolveVia, type ResolvedVia } from './context'
import { memorySystemPrompt, memoryUserPrompt, narratorSystemPrompt, orchestratorSystemPrompt, setupSystemPrompt, setupUserPrompt } from './prompts'

/**
 * The LLM side of a story turn, with no Firestore: given a loaded world, run the orchestrator
 * (tool proposals → rules engine → function responses, for a bounded number of rounds), then
 * the narrator. Pure apart from the Gemini calls, so it is unit-tested with MockGemini.
 *
 * Errors from the orchestrator call propagate (the caller must not persist anything); a
 * failing narrator falls back to plain event summaries so resolved results are never lost.
 */

/** Mock routing tags (MockGemini and the demo storyteller look at `request.tag`). */
export const TAGS = { setup: 'setup', orchestrate: 'orchestrate', narrate: 'narrate', memory: 'memory' } as const

/** The model call itself failed (network, quota, blocked, unusable output). Nothing was saved. */
export class StorytellerError extends Error {
  override readonly name = 'StorytellerError'
  constructor(message: string, override readonly cause?: unknown) {
    super(message)
  }
}

async function callModel(gemini: GeminiProvider, request: TextRequest): Promise<TextResponse> {
  try {
    return await gemini.generateText(request)
  } catch (err) {
    throw new StorytellerError(`model call "${request.tag}" failed: ${err instanceof Error ? err.message : String(err)}`, err)
  }
}

export interface StoryTurnInput {
  world: World
  input: string
  /** Recent log entries, oldest first. */
  recent: readonly TurnRecord[]
  orientation: Orientation
  /** Where the input came from (reply / hotspot / examine), as sent by the client. */
  via?: TurnVia | null
}

export interface StoryTurnResult {
  /** Merged resolution of startTurn and every applied tool call (outcome 0 = turn start). */
  resolution: Resolution
  narration: string
  /** Orchestrator calls made. */
  rounds: number
  /** Proposed calls beyond MAX_TOOL_CALLS_PER_TURN, answered as rejected and not applied. */
  droppedCalls: number
  narratorFailed: boolean
  /** The client's `via`, checked against the world (null if absent or no longer present). */
  via: ResolvedVia | null
  /** Memory summary calls made this turn (cheap model), and the characters whose memory was updated. */
  memoryCalls: number
  memoryUpdated: string[]
}

/** Rejection codes that are story-relevant (the narrator describes them in-world). */
const STORY_REFUSALS = new Set<CallOutcome['code']>([
  'not_found',
  'not_present',
  'illegal_move',
  'in_combat',
  'not_in_combat',
  'capacity',
  'not_allowed',
  'insufficient_gold',
])

export function storyRefusals(outcomes: readonly CallOutcome[]): string[] {
  return outcomes.filter((o) => o.status === 'rejected' && STORY_REFUSALS.has(o.code) && o.reason).map((o) => o.reason!)
}

export async function runStoryTurn(gemini: GeminiProvider, turn: StoryTurnInput): Promise<StoryTurnResult> {
  const opts = { orientation: turn.orientation }
  const original = turn.world
  const preset = original.adventure.preset
  const started = startTurn(original, opts)
  let acc = started
  let current = started.world
  const via = resolveVia(current, turn.via)
  const tools = toolDeclarations()
  const system = orchestratorSystemPrompt(preset)
  const context = buildTurnContext({ world: current, recent: turn.recent, startEvents: started.events, input: turn.input, orientation: turn.orientation, via })
  const messages: Message[] = [{ role: 'user', parts: [{ text: context }] }]
  let budget = MAX_TOOL_CALLS_PER_TURN
  let rounds = 0
  let droppedCalls = 0

  for (let round = 0; round < MAX_TOOL_ROUNDS && current.adventure.status === 'active'; round++) {
    const res = await callModel(gemini, { system, messages, tools, toolMode: 'auto', temperature: 0.8, tag: TAGS.orchestrate })
    rounds++
    if (!res.functionCalls.length) break
    const applied = res.functionCalls.slice(0, budget)
    const dropped = res.functionCalls.slice(applied.length)
    droppedCalls += dropped.length
    budget -= applied.length
    const raw: RawToolCall[] = applied.map((c) => ({ name: c.name, args: c.args }))
    const r = applyToolCalls(current, raw, opts)
    acc = mergeResolutions(acc, r, original)
    current = r.world
    const responses: Part[] = [
      ...applied.map((c, i) => ({
        functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: outcomeToFunctionResponse(r.outcomes[i]!, r.events) },
      })),
      ...dropped.map((c) => ({
        functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: { status: 'rejected', reason: 'too many tool calls this turn' } },
      })),
    ]
    if (budget <= 0) break
    messages.push({ role: 'model', parts: res.modelParts }, { role: 'user', parts: responses })
  }

  // Character memory: note who took part this turn, then fold notes into memory for characters
  // the player has left (or with many notes). The summaries run on the cheap model in parallel
  // with the narrator, so they add no latency; a failed summary keeps the notes for next time.
  const noted = noteEncounters(current, {
    turn: current.adventure.turn,
    input: turn.input,
    to: via?.kind === 'reply' ? via.character.id : null,
    examined: via?.kind === 'examine' ? via.character.id : null,
    events: acc.events,
  })
  if (noted.world !== current) {
    acc = mergeResolutions(acc, emptyResolution(noted.world), original)
    current = noted.world
  }
  const due = memoryDue(current)
  const [told, summaries] = await Promise.all([narrate(gemini, current, turn.input, acc, via), summariseMemories(gemini, due)])
  if (summaries.length) {
    const r = applyToolCalls(
      current,
      summaries.map((m) => ({ name: 'update_character_memory', args: { characterId: m.characterId, summary: m.summary } })),
      opts,
    )
    acc = mergeResolutions(acc, r, original)
  }
  return {
    resolution: acc,
    narration: told.narration,
    rounds,
    droppedCalls,
    narratorFailed: told.failed,
    via,
    memoryCalls: due.length,
    memoryUpdated: summaries.map((m) => m.characterId),
  }
}

function emptyResolution(world: World): Resolution {
  return { world, events: [], rolls: [], outcomes: [], rejections: [], changed: { adventure: false, rooms: [], characters: [] } }
}

/** Cut a summary to the memory bound, at a sentence end when possible. */
export function boundMemory(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= MEMORY.maxChars) return clean
  const cut = clean.slice(0, MEMORY.maxChars)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > MEMORY.maxChars / 2 ? cut.slice(0, end + 1) : `${cut.slice(0, MEMORY.maxChars - 1)}…`
}

/**
 * One cheap text call per character: previous memory + encounter notes → new bounded memory.
 * Never throws; characters whose call failed keep their notes and are retried on a later turn.
 */
export async function summariseMemories(gemini: GeminiProvider, characters: readonly Character[]): Promise<{ characterId: string; summary: string }[]> {
  const results = await Promise.all(
    characters.map(async (c) => {
      try {
        const res = await gemini.generateText({
          model: MODELS.textLite,
          system: memorySystemPrompt(),
          messages: [
            {
              role: 'user',
              parts: [
                {
                  text: memoryUserPrompt({
                    name: c.name,
                    personality: c.attributes.personality,
                    goal: c.attributes.goal,
                    attitude: attitudeOf(c).word,
                    memory: c.memory,
                    notes: c.notes,
                  }),
                },
              ],
            },
          ],
          toolMode: 'none',
          temperature: 0.3,
          maxOutputTokens: 400,
          tag: TAGS.memory,
        })
        const summary = boundMemory(res.text)
        return summary ? { characterId: c.id, summary } : null
      } catch (err) {
        console.warn('memory summary failed; notes kept for a later turn', c.id, err)
        return null
      }
    }),
  )
  return results.filter((r): r is { characterId: string; summary: string } => !!r)
}

/** Narrator call; never throws (falls back to event summaries). */
export async function narrate(
  gemini: GeminiProvider,
  world: World,
  input: string,
  resolution: Pick<Resolution, 'events' | 'outcomes'>,
  via: ResolvedVia | null = null,
): Promise<{ narration: string; failed: boolean }> {
  const refusals = storyRefusals(resolution.outcomes)
  try {
    const res = await gemini.generateText({
      system: narratorSystemPrompt(world.adventure.preset),
      messages: [{ role: 'user', parts: [{ text: buildNarratorContext({ world, input, events: resolution.events, refusals, via }) }] }],
      toolMode: 'none',
      temperature: 0.9,
      maxOutputTokens: 600,
      tag: TAGS.narrate,
    })
    const text = res.text.trim()
    if (!text) throw new Error('empty narration')
    return { narration: truncate(text, MAX_NARRATION_CHARS), failed: false }
  } catch (err) {
    console.warn('narrator failed, using event summaries', err)
    return { narration: truncate(fallbackNarration(resolution.events, refusals), MAX_NARRATION_CHARS), failed: true }
  }
}

/** Direct actions: no LLM, narration is the event summaries. */
export function actionNarration(resolution: Pick<Resolution, 'events' | 'outcomes'>): string {
  const rejected = resolution.outcomes.find((o) => o.status === 'rejected')
  if (rejected) return `That didn't work: ${rejected.reason ?? 'not allowed'}.`
  return truncate(fallbackNarration(resolution.events), MAX_NARRATION_CHARS)
}

// ---------------------------------------------------------------- setup

/** What the setup call returns: the engine's setup plus an opening paragraph. */
export const SetupReplySchema = AdventureSetupSchema.extend({
  opening: z.string().max(2000).describe('2-4 sentences of second-person opening narration'),
})
export type SetupReply = z.infer<typeof SetupReplySchema>

export const SETUP_JSON_SCHEMA = simplifyJsonSchema(z.toJSONSchema(SetupReplySchema)) as Record<string, unknown>

function parseSetupJson(text: string): { ok: true; value: SetupReply } | { ok: false; error: string } {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'the reply was not valid JSON' }
  }
  const parsed = SetupReplySchema.safeParse(json)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') }
  }
  return { ok: true, value: parsed.data }
}

/**
 * Ask the model for a new adventure's outline, first room and opening. One retry with the
 * validation error fed back; throws StorytellerError if both attempts are unusable.
 */
export async function generateSetup(
  gemini: GeminiProvider,
  preset: Preset,
  premise: string | undefined,
  orientation: Orientation = 'landscape',
): Promise<{ setup: AdventureSetup; opening: string }> {
  const system = setupSystemPrompt(preset, orientation)
  const messages: Message[] = [{ role: 'user', parts: [{ text: setupUserPrompt(premise) }] }]
  let lastError = 'no reply'
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await callModel(gemini, { system, messages, responseJsonSchema: SETUP_JSON_SCHEMA, temperature: 1, tag: TAGS.setup })
    const parsed = parseSetupJson(res.text)
    if (parsed.ok) {
      const { opening, ...setup } = parsed.value
      return { setup, opening: opening.trim() }
    }
    lastError = parsed.error
    messages.push(
      { role: 'model', parts: res.modelParts.length ? res.modelParts : [{ text: res.text || '(empty)' }] },
      { role: 'user', parts: [{ text: `That reply could not be used (${lastError}). Reply again with only JSON matching the schema.` }] },
    )
  }
  throw new StorytellerError(`adventure setup was unusable: ${lastError}`)
}
