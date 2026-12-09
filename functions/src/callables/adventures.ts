import { randomBytes } from 'node:crypto'
import {
  ADVENTURE_SUBCOLLECTIONS,
  CreateAdventureRequestSchema,
  DeleteAdventureRequestSchema,
  MAX_SAVES,
  MEDIA_SUBCOLLECTIONS,
  OWNER_FIELD,
  adventureArtStyle,
  storagePaths,
  RenameAdventureRequestSchema,
  createAdventure as buildAdventure,
  imageRequestsOf,
  sanitisePlayerName,
  type CreateAdventureResponse,
  type OkResponse,
  type TurnRecord,
} from '@adventure/shared'
import { LLM_CALLABLE_TIMEOUT_SECONDS } from '../config/limits'
import { GEMINI_SECRETS } from '../config/secrets'
import { prepareImageRequests } from '../game/images'
import { generateSetup } from '../game/pipeline'
import { PRESET_STYLES } from '../game/prompts'
import { storyteller } from '../game/provider'
import { db } from '../firebase'
import { assertOwner, consumeQuotaTx, enforceRateLimit, refs, refundQuotaFor, saveWorld } from '../game/store'
import { firebaseAssetStore, type AssetFileStore } from '../images/storage'
import { ERROR_REASONS, fail, toHttpsError } from './errors'
import { playerCallable } from './player'
import { parseInput } from './util'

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
export const createAdventure = playerCallable<CreateAdventureResponse>(
  { secrets: GEMINI_SECRETS, timeoutSeconds: LLM_CALLABLE_TIMEOUT_SECONDS },
  async (request, uid) => {
    const input = parseInput(CreateAdventureRequestSchema, request.data)
    await enforceRateLimit(uid, 'create')
    const nowMs = Date.now()

    // Cheap pre-check so a full slot list never costs an LLM call (authoritative check below).
    const existing = await ownerQuery(uid).count().get()
    if (existing.data().count >= MAX_SAVES) throw fail('failed-precondition', savesFullMessage, ERROR_REASONS.savesFull)

    // M12: untrusted; sanitised here (letters, spaces, ' - . only, PLAYER_NAME_MAX) and again by the
    // engine. Empty means a name the premise gives, else a random one from the preset's list.
    const playerName = sanitisePlayerName(input.playerName)
    const day = await db().runTransaction((tx) => consumeQuotaTx(tx, uid, nowMs))
    try {
      const { setup, opening } = await generateSetup(storyteller(), input.preset, input.premise, input.orientation, playerName || undefined)
      const created = buildAdventure(setup, {
        ownerUid: uid,
        preset: input.preset,
        premise: input.premise ?? '',
        // M17: "Default" (no style sent) keeps the preset's own art line, exactly as before.
        artStyle: adventureArtStyle(PRESET_STYLES[input.preset].artStyle, input.artStyle),
        artStyleId: input.artStyle ?? null,
        mediaHome: 'adventure',
        seed: randomBytes(16).toString('hex'),
        nowMs,
        orientation: input.orientation,
        playerName,
      })
      const ref = refs.adventures().doc()
      const startRoom = created.world.rooms[created.world.adventure.currentRoomId]!
      await db().runTransaction(async (tx) => {
        const user = await tx.get(refs.user(uid))
        const owned = await tx.get(ownerQuery(uid))
        if (owned.size >= MAX_SAVES) throw fail('failed-precondition', savesFullMessage, ERROR_REASONS.savesFull)
        const { world } = await prepareImageRequests(tx, ref.id, created.world, imageRequestsOf(created.events))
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
export const renameAdventure = playerCallable<OkResponse>(async (request, uid) => {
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
 * Delete a save and everything generated for it (owner only; M17). In order, each step safe to
 * repeat, so a failed or interrupted delete is finished by asking again:
 *   1. mark the adventure `deletingAtMs` (transaction): from then on every callable treats it as
 *      gone, a turn still in flight fails its final transaction and writes nothing, and the
 *      background jobs (pictures, themes, voice clips) neither start nor finish for it (a job that
 *      was already drawing removes its own upload);
 *   2. delete every subcollection recursively and in pages (rooms, characters, turns, storybook,
 *      and the media: assets, themes, ttsClips, recipes);
 *   3. delete every Storage file under `media/{ownerUid}/{adventureId}/`, page by page;
 *   4. delete the adventure document.
 * A save that no longer exists is already deleted: `ok`. An adventure from before M17 may still
 * show pictures from the old global caches: those are never deleted here (other old saves may use
 * them; `npm run legacy-media` removes the ones no save references).
 */
export const deleteAdventure = playerCallable<OkResponse>(async (request, uid) => {
  const input = parseInput(DeleteAdventureRequestSchema, request.data)
  await enforceRateLimit(uid, 'manage')
  await deleteAdventureFully(input.adventureId, uid)
  return { ok: true }
})

/** Steps 1–4 above (exported for tests). Throws only if a step failed; repeat to finish. */
export async function deleteAdventureFully(adventureId: string, uid: string, store: Pick<AssetFileStore, 'removePrefix'> = firebaseAssetStore()): Promise<void> {
  const ref = refs.adventure(adventureId)
  const marked = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return false
    assertOwner(snap, uid)
    if (!snap.get('deletingAtMs')) tx.update(ref, { deletingAtMs: Date.now(), lock: null })
    return true
  })
  if (!marked) return
  // Every subcollection there is, the known ones included (also any written by a racing request).
  const known = [ADVENTURE_SUBCOLLECTIONS.rooms, ADVENTURE_SUBCOLLECTIONS.characters, ADVENTURE_SUBCOLLECTIONS.turns, ADVENTURE_SUBCOLLECTIONS.storybook, ...MEDIA_SUBCOLLECTIONS]
  const listed = (await ref.listCollections()).map((c) => c.id)
  for (const name of new Set([...known, ...listed])) await db().recursiveDelete(ref.collection(name))
  await store.removePrefix(storagePaths.adventurePrefix(uid, adventureId))
  await ref.delete()
}
