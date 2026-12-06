import { randomBytes } from 'node:crypto'
import {
  CreateAdventureRequestSchema,
  DeleteAdventureRequestSchema,
  MAX_SAVES,
  OWNER_FIELD,
  RenameAdventureRequestSchema,
  createAdventure as buildAdventure,
  imageRequestsOf,
  type CreateAdventureResponse,
  type OkResponse,
  type TurnRecord,
} from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { LLM_CALLABLE_TIMEOUT_SECONDS } from '../config/limits'
import { GEMINI_SECRETS } from '../config/secrets'
import { prepareImageRequests } from '../game/images'
import { generateSetup } from '../game/pipeline'
import { PRESET_STYLES } from '../game/prompts'
import { storyteller } from '../game/provider'
import { db } from '../firebase'
import { assertOwner, consumeQuotaTx, enforceRateLimit, refs, refundQuotaFor, saveWorld } from '../game/store'
import { ERROR_REASONS, fail, toHttpsError } from './errors'
import { parseInput, requireAuth } from './util'

const savesFullMessage = `You already have ${MAX_SAVES} saved adventures. Delete one to start a new adventure.`

function ownerQuery(uid: string) {
  return refs.adventures().where(OWNER_FIELD, '==', uid)
}

/**
 * New adventure from a preset (+ optional premise): the LLM proposes title, three-act outline,
 * first room, starting items and an opening; the engine builds the world. The MAX_SAVES limit
 * is enforced in the final transaction (which also reads and writes users/{uid}, so two
 * concurrent creates by one player serialise and cannot both squeeze into the last slot).
 */
export const createAdventure = onCall<unknown, Promise<CreateAdventureResponse>>(
  { secrets: GEMINI_SECRETS, timeoutSeconds: LLM_CALLABLE_TIMEOUT_SECONDS },
  async (request) => {
    const uid = requireAuth(request)
    const input = parseInput(CreateAdventureRequestSchema, request.data)
    await enforceRateLimit(uid, 'create')
    const nowMs = Date.now()

    // Cheap pre-check so a full slot list never costs an LLM call (authoritative check below).
    const existing = await ownerQuery(uid).count().get()
    if (existing.data().count >= MAX_SAVES) throw fail('failed-precondition', savesFullMessage, ERROR_REASONS.savesFull)

    const day = await db().runTransaction((tx) => consumeQuotaTx(tx, uid, nowMs))
    try {
      const { setup, opening } = await generateSetup(storyteller(), input.preset, input.premise, input.orientation)
      const created = buildAdventure(setup, {
        ownerUid: uid,
        preset: input.preset,
        premise: input.premise ?? '',
        artStyle: PRESET_STYLES[input.preset].artStyle,
        seed: randomBytes(16).toString('hex'),
        nowMs,
        orientation: input.orientation,
      })
      const ref = refs.adventures().doc()
      const startRoom = created.world.rooms[created.world.adventure.currentRoomId]!
      await db().runTransaction(async (tx) => {
        const user = await tx.get(refs.user(uid))
        const owned = await tx.get(ownerQuery(uid))
        if (owned.size >= MAX_SAVES) throw fail('failed-precondition', savesFullMessage, ERROR_REASONS.savesFull)
        const { world } = await prepareImageRequests(tx, created.world, imageRequestsOf(created.events))
        const record: TurnRecord = {
          n: 0,
          storyTurn: 0,
          input: { kind: 'system', text: input.premise ? `New adventure: ${input.premise}` : 'New adventure', ref: null, to: null, item: null },
          orientation: input.orientation,
          narration: opening || startRoom.description || `You arrive at ${startRoom.name}.`,
          events: created.events,
          rolls: [],
          outcomes: [],
          act: world.adventure.act,
          tension: world.adventure.tension,
          createdAtMs: nowMs,
        }
        saveWorld(tx, { adventureId: ref.id, before: null, after: world, meta: { logSeq: 1, lock: null, lastError: null }, touch: nowMs, record })
        tx.set(refs.user(uid), { lastCreatedAtMs: nowMs, ...(user.exists ? {} : { createdAtMs: nowMs }) }, { merge: true })
      })
      return { adventureId: ref.id }
    } catch (err) {
      await refundQuotaFor(uid, day)
      throw toHttpsError(err)
    }
  },
)

/** Rename a save (owner only). Does not change "last played". */
export const renameAdventure = onCall<unknown, Promise<OkResponse>>(async (request) => {
  const uid = requireAuth(request)
  const input = parseInput(RenameAdventureRequestSchema, request.data)
  await enforceRateLimit(uid, 'manage')
  await db().runTransaction(async (tx) => {
    const ref = refs.adventure(input.adventureId)
    assertOwner(await tx.get(ref), uid)
    tx.update(ref, { title: input.title })
  })
  return { ok: true }
})

/**
 * Delete a save and all its subcollections (owner only). Global `assets/` and `recipes/`
 * are shared with other players and are kept. A turn still in flight for this adventure
 * fails its final transaction (the doc is gone) and writes nothing.
 */
export const deleteAdventure = onCall<unknown, Promise<OkResponse>>(async (request) => {
  const uid = requireAuth(request)
  const input = parseInput(DeleteAdventureRequestSchema, request.data)
  await enforceRateLimit(uid, 'manage')
  const ref = refs.adventure(input.adventureId)
  assertOwner(await ref.get(), uid)
  await db().recursiveDelete(ref)
  return { ok: true }
})
