import { randomUUID } from 'node:crypto'
import {
  CraftItemsRequestSchema,
  applyPlayerAction,
  combineText,
  imageRequestsOf,
  newRecipe,
  protectedItems,
  recipePairKey,
  usableRecipe,
  type AdventureDoc,
  type CraftItemsResponse,
  type Item,
  type Orientation,
  type Recipe,
  type TurnRecord,
  type World,
} from '@adventure/shared'
import { FieldValue, type Transaction } from 'firebase-admin/firestore'
import { LLM_CALLABLE_TIMEOUT_SECONDS, TURN_LOCK_TTL_MS } from '../config/limits'
import { db } from '../firebase'
import { proposeRecipe, type RecipeOutcome } from '../game/crafting'
import { prepareImageRequests } from '../game/images'
import { StorytellerError, actionNarration } from '../game/pipeline'
import { MODEL_SECRETS, geminiForPlayer, keyProblemOf } from '../gemini/resolve'
import { consumeQuotaTx, enforceRateLimit, legacyRefs, loadWorld, lockActive, ownedAdventure, readsLegacyMedia, refs, refundQuotaFor, saveWorld } from '../game/store'
import { ERROR_REASONS, fail, toHttpsError } from './errors'
import { playerCallable } from './player'
import { parseInput } from './util'

const busyMessage = 'Your previous action is still being played. Wait a moment.'

/**
 * Combine two hotbar items (M5).
 *
 *   1. claim  — transaction: owner, active, no turn in flight, both items in the hotbar, not in
 *               combat; read the adventure's `recipes/{pairKey}`. A cached recipe (or refusal) is applied right
 *               here in the same transaction: no model call, no turn quota. On a miss: count one
 *               LLM action against the daily quota and take the turn lock.
 *   2. model  — ask for the result (or a refusal); see game/crafting.ts.
 *   3. commit — transaction: lock still ours; re-read the recipe: if one was stored for this
 *               pair meanwhile, it wins (the same pair always makes the same item in an adventure);
 *               otherwise store ours. Apply the craft (engine clamps to the act budget), queue
 *               the icon through the asset cache, save, log, release the lock.
 * A model failure releases the lock and refunds the quota; nothing else was written, so both
 * ingredients stay in the hotbar.
 */
export const craftItems = playerCallable<CraftItemsResponse>(
  { secrets: MODEL_SECRETS, timeoutSeconds: LLM_CALLABLE_TIMEOUT_SECONDS },
  async (request, uid, player) => {
    const input = parseInput(CraftItemsRequestSchema, request.data)
    await enforceRateLimit(uid, 'craft')
    const advRef = refs.adventure(input.adventureId)
    const token = randomUUID()
    const startedAtMs = Date.now()
    const base = { adventureId: input.adventureId, itemIdA: input.itemIdA, itemIdB: input.itemIdB, orientation: input.orientation }

    type Claim = { done: Applied } | { day: string; key: string; a: Item; b: Item; preset: World['adventure']['preset'] }
    const claim: Claim = await db().runTransaction(async (tx): Promise<Claim> => {
      const doc = ownedAdventure(await tx.get(advRef), uid)
      if (doc.status !== 'active') throw fail('failed-precondition', 'This adventure has ended.', ERROR_REASONS.ended)
      if (lockActive(doc, startedAtMs, TURN_LOCK_TTL_MS)) throw fail('aborted', busyMessage, ERROR_REASONS.turnInProgress)
      const world = await loadWorld(input.adventureId, doc, tx)
      const a = hotbarItem(world, input.itemIdA)
      const b = hotbarItem(world, input.itemIdB)
      if (!a || !b) return { done: rejected('Both items must be in your hotbar.') }
      if (world.adventure.combat) return { done: rejected('There is no time to tinker in the middle of a fight.') }
      // M11: a quest item is never a crafting input (the engine refuses it too; this saves the model call).
      const guards = protectedItems(world.adventure)
      const needed = [a, b].find((it) => guards.has(it.id))
      if (needed) return { done: rejected(`${needed.name} is needed for the quest "${guards.get(needed.id)!.title}"; it cannot be given up, used up or lost`) }
      const key = recipePairKey(a.name, b.name)
      const recipe = await readRecipe(tx, input.adventureId, key, readsLegacyMedia(world.adventure))
      if (recipe) return { done: await applyRecipe(tx, { ...base, doc, world, recipe, cached: true, store: false, nowMs: startedAtMs }) }
      const day = await consumeQuotaTx(tx, uid, startedAtMs)
      tx.update(advRef, { lock: { token, kind: 'action', input: combineText(a.name, b.name), startedAtMs } })
      return { day, key, a, b, preset: world.adventure.preset }
    })
    if ('done' in claim) {
      if (claim.done.status === 'crafted') await countUse(input.adventureId, claim.done.recipeKey)
      return claim.done.response
    }

    let outcome: RecipeOutcome
    try {
      outcome = await proposeRecipe(await geminiForPlayer(player), claim.preset, claim.a, claim.b)
    } catch (err) {
      await releaseLock(input.adventureId, token)
      await refundQuotaFor(uid, claim.day)
      if (err instanceof StorytellerError && !keyProblemOf(err)) {
        console.warn(err.message, err.cause)
        throw fail('unavailable', 'Crafting is unavailable right now. Your items are untouched — try again in a moment.', ERROR_REASONS.storyteller)
      }
      throw toHttpsError(err)
    }

    try {
      const result = await db().runTransaction(async (tx) => {
        const nowMs = Date.now()
        const snap = await tx.get(advRef)
        if (!snap.exists) throw fail('not-found', 'This adventure was deleted.')
        const doc = ownedAdventure(snap, uid)
        if (doc.lock?.token !== token) throw fail('aborted', 'This craft was interrupted. Please try again.', ERROR_REASONS.turnInProgress)
        const world = await loadWorld(input.adventureId, doc, tx)
        // First stored recipe wins: if this pair was crafted meanwhile (another window), use that one.
        const existing = await readRecipe(tx, input.adventureId, claim.key, readsLegacyMedia(world.adventure))
        const recipe = existing ?? newRecipe(claim.a.name, claim.b.name, outcome, 'llm', nowMs)
        return applyRecipe(tx, { ...base, doc, world, recipe, cached: !!existing, store: !existing, nowMs })
      })
      if (result.status === 'crafted') await countUse(input.adventureId, result.recipeKey)
      return result.response
    } catch (err) {
      await releaseLock(input.adventureId, token)
      await refundQuotaFor(uid, claim.day)
      throw toHttpsError(err)
    }
  },
)

function hotbarItem(world: World, id: string): Item | null {
  return world.adventure.player.hotbar.find((it) => it?.id === id) ?? null
}

function rejected(reason: string): Applied {
  return { status: 'rejected', recipeKey: '', response: { status: 'rejected', n: null, itemId: null, itemName: null, cached: false, reason, narration: `That didn't work: ${reason}` } }
}

interface ApplyOptions {
  adventureId: string
  doc: AdventureDoc
  world: World
  itemIdA: string
  itemIdB: string
  orientation: Orientation
  recipe: Recipe
  /** The recipe came from the cache (no model call this time). */
  cached: boolean
  /** Store the recipe (a new one from this call's model reply). */
  store: boolean
  nowMs: number
}

type Applied = { status: CraftItemsResponse['status']; recipeKey: string; response: CraftItemsResponse }

/**
 * Inside a transaction, after the adventure, world and recipe reads: apply a recipe (or its
 * refusal), queue the icon, and save. Always clears the turn lock (the caller held it or no lock
 * was taken). New recipes are stored even when the craft itself is refused or rejected, so the
 * model is never asked twice about the same pair.
 */
async function applyRecipe(tx: Transaction, o: ApplyOptions): Promise<Applied> {
  const advRef = refs.adventure(o.adventureId)
  const a = hotbarItem(o.world, o.itemIdA)!
  const b = hotbarItem(o.world, o.itemIdB)!
  const storeRecipe = () => o.store && tx.set(refs.recipe(o.adventureId, o.recipe.pairKey), o.recipe)
  const releaseIfHeld = () => o.doc.lock && tx.update(advRef, { lock: null })
  const unchanged = (status: 'refused' | 'rejected', reason: string, narration: string): Applied => {
    storeRecipe()
    releaseIfHeld()
    return { status, recipeKey: o.recipe.pairKey, response: { status, n: null, itemId: null, itemName: null, cached: o.cached, reason, narration } }
  }

  if (!o.recipe.result) {
    const reason = o.recipe.refusal ?? 'They do not fit together.'
    return unchanged('refused', reason, `${a.name} and ${b.name} cannot be combined. ${reason}`)
  }
  const res = applyPlayerAction(o.world, { kind: 'craft', itemIdA: a.id, itemIdB: b.id, result: o.recipe.result }, { orientation: o.orientation })
  const outcome = res.outcomes[0]!
  if (outcome.status === 'rejected') return unchanged('rejected', outcome.reason ?? 'not allowed', actionNarration(res))

  const prepared = await prepareImageRequests(tx, o.adventureId, res.world, imageRequestsOf(res.events), { nowMs: o.nowMs })
  const crafted = res.events.find((e) => e.type === 'item_crafted')
  const narration = actionNarration(res)
  const record: TurnRecord = {
    n: o.doc.logSeq,
    storyTurn: prepared.world.adventure.turn,
    input: { kind: 'action', text: combineText(a.name, b.name), ref: 'craft', to: null, item: null },
    orientation: o.orientation,
    narration,
    events: res.events,
    rolls: res.rolls,
    outcomes: res.outcomes,
    act: prepared.world.adventure.act,
    tension: prepared.world.adventure.tension,
    createdAtMs: o.nowMs,
  }
  storeRecipe()
  saveWorld(tx, {
    adventureId: o.adventureId,
    before: o.world,
    after: prepared.world,
    meta: { logSeq: o.doc.logSeq + 1, lock: null, lastError: o.doc.lastError },
    touch: o.nowMs,
    record,
  })
  const item = crafted?.type === 'item_crafted' ? crafted.item : null
  return {
    status: 'crafted',
    recipeKey: o.recipe.pairKey,
    response: { status: 'crafted', n: o.doc.logSeq, itemId: item?.id ?? null, itemName: item?.name ?? null, cached: o.cached, reason: null, narration },
  }
}

/**
 * The adventure's recipe for a pair (M17: recipes belong to one adventure); an old save also finds
 * one it made before M17 in the global cache (read-only).
 */
async function readRecipe(tx: Transaction, adventureId: string, key: string, legacy: boolean): Promise<Recipe | null> {
  const own = usableRecipe((await tx.get(refs.recipe(adventureId, key))).data())
  if (own || !legacy) return own
  return usableRecipe((await tx.get(legacyRefs.recipe(key))).data())
}

/** Best-effort use counter on the adventure's own recipe, outside the transaction (a global one of an old save is never written). */
async function countUse(adventureId: string, pairKey: string): Promise<void> {
  try {
    const ref = refs.recipe(adventureId, pairKey)
    if ((await ref.get()).exists) await ref.update({ uses: FieldValue.increment(1) })
  } catch (err) {
    console.warn('recipe use count failed', pairKey, err)
  }
}

async function releaseLock(adventureId: string, token: string): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = refs.adventure(adventureId)
      const snap = await tx.get(ref)
      if (snap.exists && snap.get('lock.token') === token) tx.update(ref, { lock: null })
    })
  } catch (err) {
    console.error('failed to release craft lock', adventureId, err)
  }
}
