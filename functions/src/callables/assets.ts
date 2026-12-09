import { AssetDocSchema, RetryAssetRequestSchema, type AssetDoc, type RetryAssetResponse } from '@adventure/shared'
import { db } from '../firebase'
import { allocateImages } from '../game/quota'
import { enforceRateLimit, legacyRefs, ownedAdventure, readsLegacyMedia, refs } from '../game/store'
import { adoptedAssetDoc } from '../images/prepare'
import { retryDecision, revivePatch } from '../images/lifecycle'
import { playerCallable } from './player'
import { parseInput } from './util'

/** Longest parent chain followed (background + up to 6 scars, sprite + 6 variants). */
const MAX_CHAIN = 12

/**
 * Re-queue a failed or deferred image of one of the caller's adventures. For an edit that is
 * `waiting` on its parent, the first failed/deferred ancestor is re-queued instead (the edit
 * follows once it is ready). Costs the caller one image against today's limit; bounded by
 * MAX_ASSET_ATTEMPTS per cooldown window.
 * M17: an old save's picture that exists only in the global cache and never became ready there is
 * adopted: a fresh copy is queued under the adventure (one image), the global doc is not touched.
 */
export const retryAsset = playerCallable<RetryAssetResponse>(async (request, uid) => {
  const input = parseInput(RetryAssetRequestSchema, request.data)
  await enforceRateLimit(uid, 'retryAsset')
  return db().runTransaction(async (tx) => {
    const nowMs = Date.now()
    const adventure = ownedAdventure(await tx.get(refs.adventure(input.adventureId)), uid)
    const legacy = readsLegacyMedia(adventure)
    const parse = (data: unknown): AssetDoc | null => {
      const parsed = AssetDocSchema.safeParse(data)
      return parsed.success ? parsed.data : null
    }
    /** The adventure's doc, else (old saves only) the global one, read-only. */
    const read = async (id: string): Promise<{ doc: AssetDoc; global: boolean } | null> => {
      const own = await tx.get(refs.asset(input.adventureId, id))
      if (own.exists) {
        const doc = parse(own.data())
        return doc ? { doc, global: false } : null
      }
      if (!legacy) return null
      const old = await tx.get(legacyRefs.asset(id))
      const doc = old.exists ? parse(old.data()) : null
      return doc ? { doc, global: true } : null
    }
    let found = await read(input.assetId)
    if (!found) return { result: 'busy', assetId: null }
    for (let depth = 0; found.doc.status === 'waiting' && found.doc.parentId && depth < MAX_CHAIN; depth++) {
      const parent: { doc: AssetDoc; global: boolean } | null = await read(found.doc.parentId)
      if (!parent) break
      if (parent.doc.status === 'ready') {
        if (found.global) break
        // The parent finished but this edit missed its wake-up: re-queue it (already paid for).
        tx.update(refs.asset(input.adventureId, found.doc.id), { status: 'pending', updatedAtMs: nowMs })
        return { result: 'queued', assetId: found.doc.id }
      }
      found = parent
    }
    const { doc, global } = found
    if (global) {
      // An old save's picture left unfinished in the global cache: make it again under the adventure.
      if (doc.status === 'ready') return { result: 'busy', assetId: null }
      const user = await tx.get(refs.user(uid))
      const { granted, quota } = allocateImages(user.get('quota'), nowMs, 1)
      if (!granted || !quota) return { result: 'daily_limit', assetId: null }
      tx.set(refs.asset(input.adventureId, doc.id), adoptedAssetDoc(doc, 'pending', nowMs))
      tx.set(refs.user(uid), { quota: { images: quota } }, { merge: true })
      return { result: 'queued', assetId: doc.id }
    }
    const ref = refs.asset(input.adventureId, doc.id)
    const decision = retryDecision(doc, nowMs)
    if (decision === 'busy') return { result: 'busy', assetId: null }
    if (decision === 'exhausted') return { result: 'exhausted', assetId: null }
    if (decision === 'requeue') {
      // Stuck in pending (the trigger never ran): writing it again fires the trigger. Free.
      tx.update(ref, { updatedAtMs: nowMs, claim: null })
      return { result: 'queued', assetId: doc.id }
    }
    const user = await tx.get(refs.user(uid))
    const { granted, quota } = allocateImages(user.get('quota'), nowMs, 1)
    if (!granted || !quota) return { result: 'daily_limit', assetId: null }
    tx.update(ref, revivePatch(doc, nowMs))
    tx.set(refs.user(uid), { quota: { images: quota } }, { merge: true })
    return { result: 'queued', assetId: doc.id }
  })
})
