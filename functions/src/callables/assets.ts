import { AssetDocSchema, RetryAssetRequestSchema, type AssetDoc, type RetryAssetResponse } from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { db } from '../firebase'
import { allocateImages } from '../game/quota'
import { enforceRateLimit, refs } from '../game/store'
import { retryDecision, revivePatch } from '../images/lifecycle'
import { parseInput, requireAuth } from './util'

/** Longest parent chain followed (background + up to 6 scars, sprite + 6 variants). */
const MAX_CHAIN = 12

/**
 * Re-queue a failed or deferred image. For an edit that is `waiting` on its parent, the first
 * failed/deferred ancestor is re-queued instead (the edit follows once it is ready). Costs the
 * caller one image against today's limit; bounded by MAX_ASSET_ATTEMPTS per cooldown window.
 */
export const retryAsset = onCall<unknown, Promise<RetryAssetResponse>>(async (request) => {
  const uid = requireAuth(request)
  const input = parseInput(RetryAssetRequestSchema, request.data)
  await enforceRateLimit(uid, 'retryAsset')
  return db().runTransaction(async (tx) => {
    const nowMs = Date.now()
    const read = async (id: string): Promise<AssetDoc | null> => {
      const snap = await tx.get(refs.asset(id))
      const parsed = snap.exists ? AssetDocSchema.safeParse(snap.data()) : null
      return parsed?.success ? parsed.data : null
    }
    let doc = await read(input.assetId)
    if (!doc) return { result: 'busy', assetId: null }
    for (let depth = 0; doc.status === 'waiting' && doc.parentId && depth < MAX_CHAIN; depth++) {
      const parent: AssetDoc | null = await read(doc.parentId)
      if (!parent) break
      if (parent.status === 'ready') {
        // The parent finished but this edit missed its wake-up: re-queue it (already paid for).
        tx.update(refs.asset(doc.id), { status: 'pending', updatedAtMs: nowMs })
        return { result: 'queued', assetId: doc.id }
      }
      doc = parent
    }
    const decision = retryDecision(doc, nowMs)
    if (decision === 'busy') return { result: 'busy', assetId: null }
    if (decision === 'exhausted') return { result: 'exhausted', assetId: null }
    if (decision === 'requeue') {
      // Stuck in pending (the trigger never ran): writing it again fires the trigger. Free.
      tx.update(refs.asset(doc.id), { updatedAtMs: nowMs, claim: null })
      return { result: 'queued', assetId: doc.id }
    }
    const user = await tx.get(refs.user(uid))
    const { granted, quota } = allocateImages(user.get('quota'), nowMs, 1)
    if (!granted || !quota) return { result: 'daily_limit', assetId: null }
    tx.update(refs.asset(doc.id), revivePatch(doc, nowMs))
    tx.set(refs.user(uid), { quota: { images: quota } }, { merge: true })
    return { result: 'queued', assetId: doc.id }
  })
})
