import { randomUUID } from 'node:crypto'
import {
  EnsureOrientationRequestSchema,
  PlayerActionRequestSchema,
  TakeTurnRequestSchema,
  applyPlayerAction,
  currentRoom,
  wearLine,
  drawOptionsOf,
  ensureOrientation as ensureOrientationPure,
  markHotspotUsed,
  imageRequestsOf,
  missingImageRequests,
  normaliseSettings,
  usableRecipe,
  type ClientPlayerAction,
  type EnsureOrientationResponse,
  type Orientation,
  type PlayerAction,
  type PlayerActionResponse,
  type TakeTurnResponse,
  type TurnRecord,
  type World,
} from '@adventure/shared'
import { LLM_CALLABLE_TIMEOUT_SECONDS, RECENT_TURNS_IN_CONTEXT, TURN_LOCK_TTL_MS } from '../config/limits'
import { db } from '../firebase'
import { prepareImageRequests } from '../game/images'
import type { ResolvedVia } from '../game/context'
import { actionNarration, runStoryTurn } from '../game/pipeline'
import { planThemes } from '../music/prepare'
import { MODEL_SECRETS, geminiForPlayer } from '../gemini/resolve'
import { consumeQuotaTx, enforceRateLimit, legacyRefs, loadOwnedWorld, loadRecentTurns, loadWorld, lockActive, ownedAdventure, readsLegacyMedia, refs, refundQuotaFor, saveWorld } from '../game/store'
import { ERROR_REASONS, fail, toHttpsError } from './errors'
import { playerCallable } from './player'
import { parseInput } from './util'

const busyMessage = 'Your previous action is still being played. Wait a moment.'

/**
 * The adventure's recipe cache for story turns (outside any transaction; see runStoryTurn's
 * `recipes`). M17: per adventure; an old save also finds its recipes in the global cache (read-only).
 */
function recipeLookup(adventureId: string, legacy: boolean) {
  return async (pairKey: string) => {
    const own = usableRecipe((await refs.recipe(adventureId, pairKey).get()).data())
    if (own || !legacy) return own
    return usableRecipe((await legacyRefs.recipe(pairKey).get()).data())
  }
}

/**
 * One story turn (README "Turn pipeline"):
 *   1. claim  — transaction: owner, active, no other turn in flight (lock), expectedTurn,
 *               daily quota; sets `lock` (holding the input) on the adventure.
 *   2. load   — whole world + recent log (stable: every writer respects the lock).
 *   3. LLM    — orchestrator rounds through the rules engine, then the narrator (pipeline.ts).
 *   4. commit — transaction: lock token still ours, then adventure + changed rooms/characters
 *               + turns/{n} in one atomic write, lock cleared, updatedAtMs set.
 * On any failure before the commit: nothing of the turn is written, the lock is released,
 * the input is kept in `lastError` for a retry, and the quota is refunded.
 * M12: when the storyteller rejects the input (reject_input), nothing of the turn is written either:
 * the lock is released without an error, the daily turn refunded, and the answer says `rejected`
 * (the turn counter and the log are unchanged, so the client's expectedTurn stays valid).
 */
export const takeTurn = playerCallable<TakeTurnResponse>(
  { secrets: MODEL_SECRETS, timeoutSeconds: LLM_CALLABLE_TIMEOUT_SECONDS },
  async (request, uid, player) => {
    const input = parseInput(TakeTurnRequestSchema, request.data)
    await enforceRateLimit(uid, 'turn')
    const advRef = refs.adventure(input.adventureId)
    const token = randomUUID()
    const startedAtMs = Date.now()

    const day = await db().runTransaction(async (tx) => {
      const doc = ownedAdventure(await tx.get(advRef), uid)
      if (doc.status !== 'active') throw fail('failed-precondition', 'This adventure has ended.', ERROR_REASONS.ended)
      if (lockActive(doc, startedAtMs, TURN_LOCK_TTL_MS)) throw fail('aborted', busyMessage, ERROR_REASONS.turnInProgress)
      if (input.expectedTurn !== doc.turn) {
        throw fail('failed-precondition', 'The story moved on in another window. Your view has been refreshed.', ERROR_REASONS.staleTurn)
      }
      const day = await consumeQuotaTx(tx, uid, startedAtMs)
      tx.update(advRef, { lock: { token, kind: 'turn', input: input.text, startedAtMs }, lastError: null })
      return day
    })

    try {
      const [{ world }, recent, settingsSnap] = await Promise.all([
        loadOwnedWorld(input.adventureId, uid),
        loadRecentTurns(input.adventureId, RECENT_TURNS_IN_CONTEXT),
        refs.settings(uid).get(),
      ])
      // The player's settings may switch optional generation off (M9): picture edits here, themes below.
      const settings = normaliseSettings(settingsSnap.data())
      const result = await runStoryTurn(await geminiForPlayer(player), {
        world,
        input: input.text,
        recent,
        orientation: input.orientation,
        via: input.via ?? null,
        recipes: recipeLookup(input.adventureId, readsLegacyMedia(world.adventure)),
        draw: drawOptionsOf(settings),
      })
      if (result.rejected) {
        // Zero side effects: no world, log, hotspot or recipe write. The lock goes (no error to show)
        // and the daily turn is given back; the rate-limit token stays spent.
        await releaseTurn(input.adventureId, token, null)
        await refundQuotaFor(uid, day)
        console.info('turn input rejected by the storyteller', { adventureId: input.adventureId, reason: result.rejected.reason.slice(0, 200) })
        return { n: null, turn: world.adventure.turn, narration: '', status: world.adventure.status, rejected: true }
      }
      // A turn that came from tapping a hotspot uses it up (M10): it is no longer highlighted or
      // tappable in that room, which the turn may have left. Stored on the room, so it survives reloads.
      const final =
        result.via?.kind === 'hotspot'
          ? { ...result.resolution, world: markHotspotUsed(result.resolution.world, world.adventure.currentRoomId, result.via.hotspot.id) }
          : result.resolution
      const nowMs = Date.now()

      const n = await db().runTransaction(async (tx) => {
        const snap = await tx.get(advRef)
        if (!snap.exists) throw fail('not-found', 'This adventure was deleted.')
        const doc = ownedAdventure(snap, uid)
        if (doc.lock?.token !== token || doc.turn !== world.adventure.turn) {
          throw fail('aborted', 'This turn was interrupted. Please try again.', ERROR_REASONS.turnInProgress)
        }
        // Recipes first made by this turn's craft_item calls: stored unless someone else's is there now.
        const recipeSnaps = result.newRecipes.length ? await tx.getAll(...result.newRecipes.map((r) => refs.recipe(input.adventureId, r.pairKey))) : []
        // Character themes (M9): reads now, writes after the image seam (reads must come first).
        const direct = result.via?.kind === 'reply' ? { to: result.via.character.id } : result.via?.kind === 'examine' ? { examined: result.via.character.id } : {}
        const themes = await planThemes(tx, input.adventureId, final.world, final.events, { uid, settings, nowMs, direct })
        const imaged = await prepareImageRequests(tx, input.adventureId, final.world, imageRequestsOf(final.events))
        const prepared = { ...imaged, world: themes.apply(imaged.world) }
        const record: TurnRecord = {
          n: doc.logSeq,
          storyTurn: prepared.world.adventure.turn,
          input: turnInputOf(input.text, result.via, input.via?.kind === 'use' && !!input.via.tap),
          orientation: input.orientation,
          narration: result.narration,
          events: final.events,
          rolls: final.rolls,
          outcomes: final.outcomes,
          act: prepared.world.adventure.act,
          tension: prepared.world.adventure.tension,
          createdAtMs: nowMs,
        }
        saveWorld(tx, {
          adventureId: input.adventureId,
          before: world,
          after: prepared.world,
          // The title may have been renamed while the LLM was busy: keep the fresh one.
          meta: { logSeq: doc.logSeq + 1, lock: null, lastError: null, title: doc.title },
          touch: nowMs,
          record,
        })
        result.newRecipes.forEach((r, i) => {
          if (!usableRecipe(recipeSnaps[i]?.data())) tx.set(refs.recipe(input.adventureId, r.pairKey), r)
        })
        return doc.logSeq
      })
      return { n, turn: final.world.adventure.turn, narration: result.narration, status: final.world.adventure.status, rejected: false }
    } catch (err) {
      const httpsError = toHttpsError(err)
      await releaseTurn(input.adventureId, token, { message: httpsError.message, input: input.text, atMs: Date.now() })
      await refundQuotaFor(uid, day)
      throw httpsError
    }
  },
)

/** Log input for a story turn: typed (possibly addressed to a character) or a scene tap. */
export function turnInputOf(text: string, via: ResolvedVia | null, tapped = false): TurnRecord['input'] {
  switch (via?.kind) {
    case 'reply':
      return { kind: 'text', text, ref: null, to: via.character.id, item: null }
    case 'examine':
      return { kind: 'hotspot', text, ref: via.character.id, to: null, item: null }
    case 'hotspot':
      return { kind: 'hotspot', text, ref: via.hotspot.id, to: null, item: null }
    case 'use':
      // Tapped a hotspot/character with the item selected, or typed with it selected.
      if (tapped && (via.hotspot || via.character)) return { kind: 'hotspot', text, ref: via.hotspot?.id ?? via.character!.id, to: null, item: via.item.id }
      return { kind: 'text', text, ref: via.hotspot?.id ?? null, to: via.character?.id ?? null, item: via.item.id }
    default:
      return { kind: 'text', text, ref: null, to: null, item: null }
  }
}

/** Clear our lock (only if it is still ours); `lastError` null for a turn that ended cleanly without a write. */
async function releaseTurn(adventureId: string, token: string, lastError: { message: string; input: string; atMs: number } | null): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = refs.adventure(adventureId)
      const snap = await tx.get(ref)
      if (snap.exists && snap.get('lock.token') === token) tx.update(ref, { lock: null, lastError: lastError ? { ...lastError, message: lastError.message.slice(0, 500) } : null })
    })
  } catch (err) {
    console.error('failed to release turn lock', adventureId, err)
  }
}

/** Text equivalent of a direct action, for the log. */
export function describeAction(action: ClientPlayerAction, world: World): string {
  const hotbarName = (id: string) => world.adventure.player.hotbar.find((it) => it?.id === id)?.name ?? id
  switch (action.kind) {
    case 'drop':
      return `Drop ${hotbarName(action.itemId)}`
    case 'pick_up':
      return `Pick up ${currentRoom(world).groundItems.find((it) => it.id === action.itemId)?.name ?? action.itemId}`
    case 'swap_slots':
      return `Swap hotbar slots ${action.from + 1} and ${action.to + 1}`
    case 'consume':
      return `Use ${hotbarName(action.itemId)}`
    case 'combat_attack':
      return `Attack ${world.characters[action.targetId]?.name ?? action.targetId}${action.itemId ? ` with ${hotbarName(action.itemId)}` : ''}`
    case 'combat_defend':
      return 'Defend'
    case 'combat_flee':
      return 'Flee'
    case 'combat_use_item':
      return `Use ${hotbarName(action.itemId)}`
    case 'equip':
    case 'unequip':
      // M22: putting on and taking off (code only, like every action here).
      return wearLine(action, world)
    default:
      return 'Action'
  }
}

/**
 * Direct engine action, no LLM (drop, pick up, swap, consume, combat choices). One
 * transaction: load, apply, save. A rejected action writes nothing and is returned as
 * `status: 'rejected'` (not an error) so the UI can show the reason.
 */
export const playerAction = playerCallable<PlayerActionResponse>(async (request, uid) => {
  const input = parseInput(PlayerActionRequestSchema, request.data)
  await enforceRateLimit(uid, 'action')
  const action = input.action as ClientPlayerAction
  return runCodeAction(uid, input, action, (world) => ({ text: describeAction(action, world), narration: null }), { themes: true })
})

/** How a code action is written to the log: its input line and (null: from the engine's events) its narration. */
export type CodeActionLog = (world: World) => { text: string; narration: string | null }

/**
 * The transaction behind every code-only callable (playerAction, M21 tradeItem): owner, active,
 * no turn in flight; load the world, apply one engine action, and (unless refused) save the world
 * and one log entry. No model call, no daily turn, and the story turn counter does not move.
 * `themes`: a character met through the action may get a theme queued (playerAction, as before).
 */
export async function runCodeAction(
  uid: string,
  input: { adventureId: string; orientation: Orientation },
  action: PlayerAction,
  log: CodeActionLog,
  opts: { themes: boolean },
): Promise<PlayerActionResponse> {
  const advRef = refs.adventure(input.adventureId)
  return db().runTransaction(async (tx) => {
    const nowMs = Date.now()
    const doc = ownedAdventure(await tx.get(advRef), uid)
    if (doc.status !== 'active') throw fail('failed-precondition', 'This adventure has ended.', ERROR_REASONS.ended)
    if (lockActive(doc, nowMs, TURN_LOCK_TTL_MS)) throw fail('aborted', busyMessage, ERROR_REASONS.turnInProgress)
    const world = await loadWorld(input.adventureId, doc, tx)
    const settings = normaliseSettings((await tx.get(refs.settings(uid))).data())
    const res = applyPlayerAction(world, action, { orientation: input.orientation, draw: drawOptionsOf(settings) })
    const outcome = res.outcomes[0]!
    if (outcome.status === 'rejected') return { n: null, status: 'rejected' as const, reason: outcome.reason, narration: actionNarration(res) }
    const line = log(world)
    const narration = line.narration ?? actionNarration(res)
    const themes = opts.themes ? await planThemes(tx, input.adventureId, res.world, res.events, { uid, settings, nowMs }) : null
    const imaged = await prepareImageRequests(tx, input.adventureId, res.world, imageRequestsOf(res.events))
    const prepared = { ...imaged, world: themes ? themes.apply(imaged.world) : imaged.world }
    const record: TurnRecord = {
      n: doc.logSeq,
      storyTurn: prepared.world.adventure.turn,
      input: { kind: 'action', text: line.text, ref: action.kind, to: null, item: null },
      orientation: input.orientation,
      narration,
      events: res.events,
      rolls: res.rolls,
      outcomes: res.outcomes,
      act: prepared.world.adventure.act,
      tension: prepared.world.adventure.tension,
      createdAtMs: nowMs,
    }
    saveWorld(tx, {
      adventureId: input.adventureId,
      before: world,
      after: prepared.world,
      meta: { logSeq: doc.logSeq + 1, lock: null, lastError: doc.lastError },
      touch: nowMs,
      record,
    })
    return { n: doc.logSeq, status: outcome.status, reason: outcome.reason, narration }
  })
}

/**
 * The device switched orientation (or the save was opened on another device): make sure the
 * current room has a background chain for it (base + every scar replayed), queued for
 * generation. Also repairs visible images that never got an asset id (saves from before M3).
 * No-op while a turn is in flight (the turn itself initialises the variant for its orientation).
 */
export const ensureOrientation = playerCallable<EnsureOrientationResponse>(async (request, uid) => {
  const input = parseInput(EnsureOrientationRequestSchema, request.data)
  await enforceRateLimit(uid, 'orientation')
  const advRef = refs.adventure(input.adventureId)
  return db().runTransaction(async (tx) => {
    const doc = ownedAdventure(await tx.get(advRef), uid)
    if (lockActive(doc, Date.now(), TURN_LOCK_TTL_MS)) return { changed: false }
    const world = await loadWorld(input.adventureId, doc, tx)
    const ensured = ensureOrientationPure(world, input.orientation)
    const next = ensured.world
    const requests = ensured.requests.length ? ensured.requests : missingImageRequests(next, input.orientation)
    if (!requests.length) return { changed: false }
    const prepared = await prepareImageRequests(tx, input.adventureId, next, requests)
    saveWorld(tx, {
      adventureId: input.adventureId,
      before: world,
      after: prepared.world,
      meta: { logSeq: doc.logSeq, lock: doc.lock, lastError: doc.lastError },
      touch: false,
    })
    return { changed: true }
  })
})
