import {
  AdventureSetupSchema,
  ItemProposalSchema,
  MEMORY,
  PLAYER_ID,
  PrimaryProposalSchema,
  applyCombatPass,
  applyToolCalls,
  attitudeOf,
  forceEnding,
  shouldForceEnding,
  memoryDue,
  noteEncounters,
  mergeResolutions,
  newRecipe,
  outcomeToFunctionResponse,
  parseToolCall,
  recipePairKey,
  simplifyJsonSchema,
  startTurn,
  toolDeclarations,
  truncate,
  type AdventureSetup,
  type CallOutcome,
  type DrawOptions,
  type Character,
  type Orientation,
  type Preset,
  type RawToolCall,
  type Recipe,
  type ResolvedEvent,
  type Resolution,
  type StartedTurn,
  type TurnRecord,
  type TurnVia,
  type World,
} from '@adventure/shared'
import { z } from 'zod'
import { CAST_CALL_TIMEOUT_MS, MAX_NARRATION_CHARS, MAX_TOOL_CALLS_PER_TURN, MAX_TOOL_ROUNDS, NARRATOR_RESERVE_MS, STORY_MODEL_BUDGET_MS } from '../config/limits'
import { MODELS } from '../config/models'
import type { GeminiProvider, Message, Part, TextRequest, TextResponse } from '../gemini'
import { writeOwedCast } from './cast'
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
export const TAGS = {
  setup: 'setup',
  orchestrate: 'orchestrate',
  narrate: 'narrate',
  memory: 'memory',
  craft: 'craft',
  storybook: 'storybook',
  /** M17: the dedicated calls that write an overdue fight's foe / the owed trader (cast.ts). */
  castFoe: 'cast-foe',
  castTrader: 'cast-trader',
} as const

/** The model call itself failed (network, quota, blocked, unusable output). Nothing was saved. */
export class StorytellerError extends Error {
  override readonly name = 'StorytellerError'
  constructor(message: string, override readonly cause?: unknown) {
    super(message)
  }
}

export async function callModel(gemini: GeminiProvider, request: TextRequest): Promise<TextResponse> {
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
  /** Where the input came from (reply / hotspot / examine / use), as sent by the client. */
  via?: TurnVia | null
  /**
   * Global recipe cache lookup (M5). When the orchestrator proposes craft_item, the established
   * recipe for that pair of item names replaces its proposed result (a cached refusal rejects
   * the call), so typed crafting gives the same item as the Combine button. Omitted: no cache.
   */
  recipes?: RecipeLookup
  nowMs?: number
  /** Paid picture edits the player's settings allow (M9 "Optional generation"); default all. */
  draw?: DrawOptions
  /** Wall-clock ms by which every model call must be done; default now + STORY_MODEL_BUDGET_MS. */
  deadlineMs?: number
}

/** Shortest time worth giving a model call; below it a later orchestrator round is skipped. */
const MIN_CALL_MS = 10_000

const timeLeft = (deadlineMs: number, reserveMs = 0) => Math.max(MIN_CALL_MS, deadlineMs - Date.now() - reserveMs)

export type RecipeLookup = (pairKey: string) => Promise<Recipe | null>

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
  /** Recipes first made by this turn's craft_item calls; the commit stores them if still absent. */
  newRecipes: Recipe[]
  /** M7: the story ran past PACING.forceEndTurn and the pipeline closed it (bittersweet). */
  forcedEnding: boolean
  /**
   * M12: the orchestrator called reject_input (the input declared an outcome, narrated the world or
   * gave orders). The whole turn is void: `resolution` is empty on the unchanged world (not even
   * the turn counter moved), nothing was narrated, and the caller must persist nothing.
   */
  rejected: { reason: string } | null
}

/** Inputs that came from a tap (a hotspot, Examine): their text is the game's own, always an attempt. */
function tappedInput(via: ResolvedVia | null): boolean {
  return via?.kind === 'hotspot' || via?.kind === 'examine'
}

/**
 * The reject_input call among a reply's calls, if the turn must be rejected. Its arguments are
 * validated like any call: an invalid one is answered as rejected (and ignored) instead. Taps are
 * never rejected (the text is the game's own template).
 */
function rejection(calls: readonly RawToolCall[], via: ResolvedVia | null): { reason: string } | null {
  for (const c of calls) {
    if (c.name !== 'reject_input') continue
    const parsed = parseToolCall(c)
    if (!parsed.ok || parsed.call.name !== 'reject_input' || tappedInput(via)) continue
    return { reason: parsed.call.args.reason }
  }
  return null
}

/** The answer to a reject_input call that does not void the turn (invalid, or a tapped input). */
function rejectInputRefused(via: ResolvedVia | null, call: RawToolCall): Record<string, unknown> {
  const parsed = parseToolCall(call)
  if (!parsed.ok) return { status: 'rejected', reason: parsed.reason }
  return { status: 'rejected', reason: tappedInput(via) ? 'a tapped action is always an attempt: play it out' : 'not applied' }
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
  // A refusal the storyteller then fixed itself (move into an unexplored exit → create_room →
  // move again) is not a failure in the story; the real narrator told such a turn as "your boot
  // slips ... nothing changes" although the player did arrive.
  const fixed = (o: CallOutcome, i: number) => outcomes.slice(i + 1).some((later) => later.name === o.name && later.status !== 'rejected')
  return outcomes.filter((o, i) => o.status === 'rejected' && STORY_REFUSALS.has(o.code) && o.reason && !fixed(o, i)).map((o) => o.reason!)
}

export async function runStoryTurn(gemini: GeminiProvider, turn: StoryTurnInput): Promise<StoryTurnResult> {
  const opts = { orientation: turn.orientation, ...(turn.draw && { draw: turn.draw }) }
  const original = turn.world
  const preset = original.adventure.preset
  const deadline = turn.deadlineMs ?? Date.now() + STORY_MODEL_BUDGET_MS
  let started: Resolution = startTurn(original, opts)
  // M17: an overdue fight or trader needs someone new, and the engine has no stock characters: a
  // dedicated storyteller call writes them, then the turn starts again from the same world with
  // them (startTurn is pure). No usable answer: nothing is staged and the debt stays owed.
  const wanted = (started as StartedTurn).castWanted
  if (wanted) {
    const cast = await writeOwedCast(gemini, original, wanted, turn.recent, Math.min(CAST_CALL_TIMEOUT_MS, Math.max(0, deadline - Date.now() - NARRATOR_RESERVE_MS - MIN_CALL_MS)))
    if (cast) started = startTurn(original, { ...opts, cast })
  }
  let acc = started
  let current = started.world
  const via = resolveVia(current, turn.via)
  const tools = toolDeclarations()
  const system = orchestratorSystemPrompt(preset, original.adventure.pacingProfile ?? 'legacy')
  const context = buildTurnContext({ world: current, recent: turn.recent, startEvents: started.events, input: turn.input, orientation: turn.orientation, via })
  const messages: Message[] = [{ role: 'user', parts: [{ text: context }] }]
  let budget = MAX_TOOL_CALLS_PER_TURN
  let rounds = 0
  let droppedCalls = 0
  const crafting = new CraftResolver(turn.recipes ?? null, turn.nowMs ?? Date.now())
  // Later rounds stay on the model that answered round 1 (it may be the fallback).
  let model: string | undefined

  for (let round = 0; round < MAX_TOOL_ROUNDS && current.adventure.status === 'active'; round++) {
    // Later rounds only while the narrator's share of the budget stays free.
    if (round > 0 && deadline - Date.now() - NARRATOR_RESERVE_MS < MIN_CALL_MS) break
    let res: TextResponse
    try {
      res = await callModel(gemini, { ...(model && { model }), system, messages, tools, toolMode: 'auto', temperature: 0.8, timeoutMs: timeLeft(deadline, NARRATOR_RESERVE_MS), tag: TAGS.orchestrate })
    } catch (err) {
      // Round 1 failing means nothing happened: the caller saves nothing and refunds the turn.
      // A later round failing (slow model, timeout) keeps what earlier rounds already resolved.
      if (round === 0) throw err
      console.warn('orchestrator round failed; narrating what was already resolved', err)
      break
    }
    rounds++
    model ??= res.model
    if (!res.functionCalls.length) break
    // M12: reject_input voids the whole turn, earlier rounds included: nothing is applied or kept.
    const rejected = rejection(res.functionCalls, via)
    if (rejected) return rejectedTurn(original, rounds, rejected, via)
    const applied = res.functionCalls.slice(0, budget)
    const dropped = res.functionCalls.slice(applied.length)
    droppedCalls += dropped.length
    budget -= applied.length
    // Crafting calls take the cached recipe's result (or are refused by a cached refusal).
    // A reject_input that did not void the turn (invalid arguments, or a tap) is answered, not applied.
    const prepared = (await crafting.prepare(current, applied.map((c) => ({ name: c.name, args: c.args })))).map((p) =>
      p.call.name === 'reject_input' ? { ...p, refusal: rejectInputRefused(via, p.call) } : p,
    )
    const runnable = prepared.flatMap((p, i) => (p.refusal === null ? [{ call: p.call, i }] : []))
    const r = applyToolCalls(current, runnable.map((x) => x.call), opts)
    crafting.settle(runnable.map((x) => prepared[x.i]!.key), r.outcomes)
    acc = mergeResolutions(acc, r, original)
    current = r.world
    const responseFor = (i: number): Record<string, unknown> => {
      const refusal = prepared[i]!.refusal
      if (refusal !== null) return typeof refusal === 'string' ? { status: 'rejected', reason: refusal } : refusal
      const at = runnable.findIndex((x) => x.i === i)
      return outcomeToFunctionResponse(r.outcomes[at]!, r.events)
    }
    const responses: Part[] = [
      ...applied.map((c, i) => ({
        functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: responseFor(i) },
      })),
      ...dropped.map((c) => ({
        functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: { status: 'rejected', reason: 'too many tool calls this turn' } },
      })),
    ]
    if (budget <= 0) break
    messages.push({ role: 'model', parts: res.modelParts }, { role: 'user', parts: responses })
  }

  // A story turn during a fight is the player's combat action. If the orchestrator made none
  // (pure talk, a narrative heal, nothing), the turn passes and the enemies act anyway (M6).
  if (original.adventure.combat && current.adventure.combat && current.adventure.status === 'active' && !acc.events.some(isPlayerCombatAction)) {
    const passed = applyCombatPass(current, opts)
    if (!passed.rejections.length) {
      acc = mergeResolutions(acc, passed, original)
      current = passed.world
    }
  }

  // M7 safety net: a story still running at PACING.forceEndTurn is closed here (bittersweet); the
  // narrator then writes the epilogue. The storyteller was warned from the wrap-up turn on.
  let forcedEnding = false
  if (shouldForceEnding(current.adventure)) {
    const closed = forceEnding(current, opts)
    if (!closed.rejections.length) {
      acc = mergeResolutions(acc, closed, original)
      current = closed.world
      forcedEnding = true
    }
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
  const [told, summaries] = await Promise.all([
    narrate(gemini, current, turn.input, acc, via, crafting.refusals, forcedEnding, timeLeft(deadline)),
    summariseMemories(gemini, due, timeLeft(deadline)),
  ])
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
    newRecipes: crafting.newRecipes(),
    forcedEnding,
    rejected: null,
  }
}

/** The void result of a rejected input (M12): the world exactly as it was, nothing to narrate. */
function rejectedTurn(world: World, rounds: number, rejected: { reason: string }, via: ResolvedVia | null): StoryTurnResult {
  return {
    resolution: emptyResolution(world),
    narration: '',
    rounds,
    droppedCalls: 0,
    narratorFailed: false,
    via,
    memoryCalls: 0,
    memoryUpdated: [],
    newRecipes: [],
    forcedEnding: false,
    rejected,
  }
}

/** Events that only a player combat action produces (the player's turn in a fight was used). */
export function isPlayerCombatAction(e: ResolvedEvent): boolean {
  switch (e.type) {
    case 'attack':
      return e.attackerId === PLAYER_ID
    case 'defended':
    case 'flee_attempt':
    case 'combat_passed':
    case 'item_used':
    case 'skill_check':
      return true
    default:
      return false
  }
}

/**
 * Keeps orchestrator craft_item calls consistent with the global recipe cache (M5): a cached
 * recipe replaces the proposed result; a cached refusal rejects the call; an uncached pair keeps
 * the orchestrator's proposal and remembers it as a new recipe if the engine accepts the craft.
 */
class CraftResolver {
  private readonly seen = new Map<string, Recipe | null>()
  private readonly fresh = new Map<string, Recipe>()
  readonly refusals: string[] = []

  constructor(
    private readonly lookup: RecipeLookup | null,
    private readonly nowMs: number,
  ) {}

  private async find(key: string): Promise<Recipe | null> {
    if (this.fresh.has(key)) return this.fresh.get(key)!
    if (!this.seen.has(key)) {
      let found: Recipe | null = null
      try {
        found = this.lookup ? await this.lookup(key) : null
      } catch (err) {
        console.warn('recipe lookup failed; using the proposed result', key, err)
      }
      this.seen.set(key, found)
    }
    return this.seen.get(key) ?? null
  }

  async prepare(world: World, calls: RawToolCall[]): Promise<{ call: RawToolCall; key: string | null; refusal: string | null }[]> {
    const out: { call: RawToolCall; key: string | null; refusal: string | null }[] = []
    for (const call of calls) {
      const args = (call.args ?? {}) as { itemIdA?: unknown; itemIdB?: unknown; result?: unknown }
      const byId = (id: unknown) => world.adventure.player.hotbar.find((it) => !!it && it.id === id) ?? null
      const a = call.name === 'craft_item' ? byId(args.itemIdA) : null
      const b = call.name === 'craft_item' ? byId(args.itemIdB) : null
      if (!a || !b || a.id === b.id) {
        out.push({ call, key: null, refusal: null })
        continue
      }
      const key = recipePairKey(a.name, b.name)
      const recipe = await this.find(key)
      if (recipe?.result) {
        out.push({ call: { name: call.name, args: { ...args, result: recipe.result } }, key: null, refusal: null })
      } else if (recipe) {
        const why = `${a.name} and ${b.name} cannot be combined: ${recipe.refusal ?? 'they do not fit together'}`
        this.refusals.push(why)
        out.push({ call, key: null, refusal: why })
      } else {
        const proposal = ItemProposalSchema.safeParse(args.result)
        if (!proposal.success) {
          out.push({ call, key: null, refusal: null }) // the engine rejects it as invalid
          continue
        }
        const made = newRecipe(a.name, b.name, { result: proposal.data }, 'turn', this.nowMs)
        this.fresh.set(key, made)
        out.push({ call: { name: call.name, args: { ...args, result: made.result } }, key, refusal: null })
      }
    }
    return out
  }

  /** Forget new recipes whose craft the engine rejected (keys in the order of the applied calls). */
  settle(keys: (string | null)[], outcomes: readonly CallOutcome[]): void {
    keys.forEach((key, i) => {
      if (key && outcomes[i]?.status === 'rejected') this.fresh.delete(key)
    })
  }

  newRecipes(): Recipe[] {
    return [...this.fresh.values()]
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
export async function summariseMemories(gemini: GeminiProvider, characters: readonly Character[], timeoutMs?: number): Promise<{ characterId: string; summary: string }[]> {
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
          ...(timeoutMs !== undefined && { timeoutMs }),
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
  extraRefusals: readonly string[] = [],
  forcedEnding = false,
  timeoutMs?: number,
): Promise<{ narration: string; failed: boolean }> {
  const refusals = [...storyRefusals(resolution.outcomes), ...extraRefusals]
  try {
    const res = await gemini.generateText({
      system: narratorSystemPrompt(world.adventure.preset),
      messages: [{ role: 'user', parts: [{ text: buildNarratorContext({ world, input, events: resolution.events, refusals, via, forcedEnding }) }] }],
      toolMode: 'none',
      temperature: 0.9,
      // The final turn's epilogue is longer than a normal turn (see epilogueBrief).
      maxOutputTokens: world.adventure.status === 'ended' ? 900 : 600,
      ...(timeoutMs !== undefined && { timeoutMs }),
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

/**
 * What the setup call returns: the engine's setup plus an opening paragraph. M11: the main quest
 * is required here (the engine's AdventureSetupSchema keeps it optional for older callers); the
 * engine builds it leniently (steps it cannot check are dropped).
 */
export const SetupReplySchema = AdventureSetupSchema.extend({
  objective: PrimaryProposalSchema,
  opening: z.string().max(2000).describe('2-4 sentences of second-person opening narration'),
})
export type SetupReply = z.infer<typeof SetupReplySchema>

export const SETUP_JSON_SCHEMA = simplifyJsonSchema(z.toJSONSchema(SetupReplySchema)) as Record<string, unknown>

const QuestlessSetupReplySchema = SetupReplySchema.omit({ objective: true })

function parseSetupJson(
  text: string,
  dropObjective = false,
): { ok: true; value: Omit<SetupReply, 'objective'> & { objective?: SetupReply['objective'] } } | { ok: false; error: string } {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'the reply was not valid JSON' }
  }
  if (dropObjective && json && typeof json === 'object') delete (json as Record<string, unknown>).objective
  const parsed = dropObjective ? QuestlessSetupReplySchema.safeParse(json) : SetupReplySchema.safeParse(json)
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
  /** M12: the player's own (sanitised) name, if they gave one: data for the opening. */
  playerName?: string,
): Promise<{ setup: AdventureSetup; opening: string }> {
  const system = setupSystemPrompt(preset, orientation)
  const messages: Message[] = [{ role: 'user', parts: [{ text: setupUserPrompt(premise, playerName) }] }]
  let lastError = 'no reply'
  const deadline = Date.now() + STORY_MODEL_BUDGET_MS
  let model: string | undefined
  let lastText = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && deadline - Date.now() < MIN_CALL_MS) break
    const res = await callModel(gemini, { ...(model && { model }), system, messages, responseJsonSchema: SETUP_JSON_SCHEMA, temperature: 1, timeoutMs: timeLeft(deadline), tag: TAGS.setup })
    model ??= res.model
    lastText = res.text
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
  // Last resort: if only the main quest was unusable, start the adventure without one (it then
  // plays like a pre-M11 save: no journal, no gates) rather than refusing to create it.
  const questless = parseSetupJson(lastText, true)
  if (questless.ok) {
    console.warn(`adventure setup: main quest unusable, starting without one (${lastError})`)
    const { opening, ...setup } = questless.value
    return { setup, opening: opening.trim() }
  }
  throw new StorytellerError(`adventure setup was unusable: ${lastError}`)
}
