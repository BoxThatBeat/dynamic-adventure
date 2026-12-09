import { AssetDocSchema, assetIdAt, withAssetId, type AssetDoc, type ImageRequest, type World } from '@adventure/shared'
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore'
import { ASSET_PIPELINE_VERSION } from '../config/limits'
import { allocateImages } from '../game/quota'
import { legacyRefs, readsLegacyMedia, refs } from '../game/store'
import { assetHash, assetKeyFor, type AssetKey } from './hash'
import { retryDecision, revivePatch } from './lifecycle'

export interface PrepareOptions {
  /** Player charged for cache misses (default: the adventure's owner). */
  uid?: string
  nowMs?: number
}

export interface PrepareResult {
  /** The world with every requested target's asset id filled in. */
  world: World
  /** Asset ids that already existed and needed no new generation (free). */
  hits: string[]
  /** Asset ids created or re-queued for generation (one image each against the daily limit). */
  queued: string[]
  /** Asset ids left without a generation because the player's daily image limit is used up. */
  deferred: string[]
}

interface Planned {
  id: string
  key: AssetKey
  request: ImageRequest
}

/** A brand-new asset doc for a request. */
export function newAssetDoc(id: string, plan: Pick<Planned, 'key' | 'request'>, status: 'pending' | 'deferred', nowMs: number): AssetDoc {
  return AssetDocSchema.parse({
    id,
    kind: plan.key.kind,
    status,
    prompt: plan.key.prompt,
    artStyle: plan.key.artStyle,
    aspectRatio: plan.key.aspectRatio,
    orientation: plan.request.target.orientation,
    transparent: plan.key.transparent,
    keyColor: null,
    parentId: plan.key.parentId,
    file: null,
    thumb: null,
    attempts: 0,
    error: null,
    claim: null,
    version: ASSET_PIPELINE_VERSION,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  } satisfies AssetDoc)
}

/**
 * Compute asset ids for the requests and write them into the world, in request order: an edit's
 * parent id is read from the world as updated so far, so a background and the scars replayed
 * onto it in one batch chain correctly. Requests whose target vanished, or whose parent has no
 * asset id (should not happen after M3), are skipped. Pure.
 */
export function planImageRequests(world: World, requests: readonly ImageRequest[]): { world: World; planned: Planned[] } {
  let next = world
  const planned: Planned[] = []
  for (const request of requests) {
    let parentId: string | null = null
    if (request.parent) {
      parentId = assetIdAt(next, request.parent) ?? null
      if (!parentId) {
        console.warn('image request skipped: parent has no asset id', request.kind, request.target)
        continue
      }
    }
    const key = assetKeyFor(request, parentId)
    const id = assetHash(key)
    const updated = withAssetId(next, request.target, id)
    if (!updated) {
      console.warn('image request skipped: target no longer exists', request.target)
      continue
    }
    next = updated
    planned.push({ id, key, request })
  }
  return { world: next, planned }
}

/**
 * ================= M3: image requests → the adventure's picture cache (M17) =================
 *
 * Called inside every persisting transaction (createAdventure, takeTurn, playerAction,
 * ensureOrientation, craftItems) after the caller's reads and before any write.
 * For each engine ImageRequest:
 *   1. hash (kind, normalised prompt, art style, aspect, transparency, parent asset id) and write
 *      the id into the world (`withAssetId`), so the client can listen to
 *      `adventures/{adventureId}/assets/{id}` at once;
 *   2. read that doc: an existing one is a hit (no generation, no charge) unless it is `deferred`,
 *      or `failed`/abandoned and retryable, in which case it is re-queued. Hits happen only within
 *      this adventure (M17: nothing is shared between adventures any more). An adventure from
 *      before M17 (`mediaHome: 'global'`) also counts a *ready* picture in the old global cache as
 *      a hit: it is read, never written (the client falls back to it the same way);
 *   3. new docs are created under the adventure, `pending` (the onDocumentWritten trigger
 *      generates them) while the player's daily image limit allows, otherwise `deferred`.
 * Callers diff the returned world against the loaded one, so every touched doc gets written.
 */
export async function prepareImageRequests(
  tx: Transaction,
  adventureId: string,
  world: World,
  requests: readonly ImageRequest[],
  options: PrepareOptions = {},
): Promise<PrepareResult> {
  const { world: next, planned } = planImageRequests(world, requests)
  const result: PrepareResult = { world: next, hits: [], queued: [], deferred: [] }
  const unique = [...new Map(planned.map((p) => [p.id, p])).values()]
  if (!unique.length) return result

  const nowMs = options.nowMs ?? Date.now()
  const uid = options.uid ?? world.adventure.ownerUid
  // ---- reads (all before any write)
  const snaps: DocumentSnapshot[] = await tx.getAll(...unique.map((p) => refs.asset(adventureId, p.id)))
  const legacy = readsLegacyMedia(world.adventure)
  const missing = unique.filter((_, i) => !snaps[i]!.exists)
  const legacySnaps = legacy && missing.length ? await tx.getAll(...missing.map((p) => legacyRefs.asset(p.id))) : []
  const legacyReady = new Set(missing.filter((_, i) => legacySnaps[i]?.exists && legacySnaps[i]!.get('status') === 'ready').map((p) => p.id))
  const user = await tx.get(refs.user(uid))

  // ---- decide
  type Miss = { plan: Planned; existing: AssetDoc | null }
  const misses: Miss[] = []
  unique.forEach((plan, i) => {
    const snap = snaps[i]!
    if (!snap.exists) {
      if (legacyReady.has(plan.id)) return result.hits.push(plan.id)
      return misses.push({ plan, existing: null })
    }
    const parsed = AssetDocSchema.safeParse(snap.data())
    if (!parsed.success) {
      console.error('unreadable asset doc; leaving it alone', plan.id, parsed.error.issues.slice(0, 3))
      return result.hits.push(plan.id)
    }
    if (retryDecision(parsed.data, nowMs) === 'revive') misses.push({ plan, existing: parsed.data })
    else result.hits.push(plan.id)
  })

  const { granted, quota } = allocateImages(user.get('quota'), nowMs, misses.length)

  // ---- writes
  misses.forEach(({ plan, existing }, i) => {
    const allowed = i < granted
    const ref = refs.asset(adventureId, plan.id)
    if (allowed) {
      if (existing) tx.update(ref, revivePatch(existing, nowMs))
      else tx.set(ref, newAssetDoc(plan.id, plan, 'pending', nowMs))
      result.queued.push(plan.id)
    } else {
      // Over the limit: a new doc is stored as deferred (so the id resolves and the UI can say
      // why there's no picture); an existing failed/deferred doc is left as it is.
      if (!existing) tx.set(ref, newAssetDoc(plan.id, plan, 'deferred', nowMs))
      result.deferred.push(plan.id)
    }
  })
  if (quota) tx.set(refs.user(uid), { quota: { images: quota } }, { merge: true })
  return result
}

/**
 * M17: a picture of an old save that exists only in the global cache and is not ready there (it was
 * pending, failed or deferred when the cache stopped being written) is "adopted": a fresh copy of
 * its doc is made under the adventure, so it can be generated there. The client prefers the
 * adventure's copy over the global one. Pure.
 */
export function adoptedAssetDoc(legacy: AssetDoc, status: 'pending' | 'deferred', nowMs: number): AssetDoc {
  return AssetDocSchema.parse({
    ...legacy,
    status,
    file: null,
    thumb: null,
    attempts: 0,
    error: null,
    claim: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  } satisfies AssetDoc)
}
