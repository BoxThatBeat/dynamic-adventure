import type { AssetDoc } from '@adventure/shared'
import { ASSET_CLAIM_TTL_MS, ASSET_RETRY_COOLDOWN_MS, MAX_ASSET_ATTEMPTS } from '../config/limits'

/**
 * Pure state rules for `assets/{id}` (see shared/src/assets.ts for the diagram). Used by the
 * request seam (prepare.ts), the generation job (job.ts) and the retry callable.
 */

/** A `generating` claim that outlived the trigger timeout: the instance died mid-job. */
export function claimIsStale(doc: Pick<AssetDoc, 'status' | 'claim'>, nowMs: number): boolean {
  return doc.status === 'generating' && (!doc.claim || nowMs - doc.claim.atMs > ASSET_CLAIM_TTL_MS)
}

export type RetryDecision = 'revive' | 'requeue' | 'busy' | 'exhausted'

/**
 * A `pending` doc that no trigger picked up for longer than a claim may live (lost trigger
 * delivery, or the trigger crashed before claiming). Re-writing it as pending fires the trigger
 * again. Already paid for, so free (M8 stuck-state recovery).
 */
export function pendingIsStale(doc: Pick<AssetDoc, 'status' | 'updatedAtMs'>, nowMs: number): boolean {
  return doc.status === 'pending' && nowMs - doc.updatedAtMs > ASSET_CLAIM_TTL_MS
}

/**
 * Should this asset be put back to `pending`? `revive` costs the requesting player one image.
 * ready / fresh pending / waiting / live generating → busy (nothing to do); stale pending →
 * requeue (free); deferred and stale generating (crashed instance) → revive;
 * failed → revive while attempts remain, or once the cooldown since the last failure passed.
 */
export function retryDecision(doc: Pick<AssetDoc, 'status' | 'claim' | 'attempts' | 'updatedAtMs'>, nowMs: number): RetryDecision {
  switch (doc.status) {
    case 'deferred':
      return 'revive'
    case 'pending':
      return pendingIsStale(doc, nowMs) ? 'requeue' : 'busy'
    case 'generating':
      return claimIsStale(doc, nowMs) ? 'revive' : 'busy'
    case 'failed':
      if (doc.attempts < MAX_ASSET_ATTEMPTS) return 'revive'
      return nowMs - doc.updatedAtMs >= ASSET_RETRY_COOLDOWN_MS ? 'revive' : 'exhausted'
    default:
      return 'busy'
  }
}

/** Fields to write when reviving (after retryDecision said so). Resets attempts after a cooldown. */
export function revivePatch(doc: Pick<AssetDoc, 'attempts'>, nowMs: number): Partial<AssetDoc> {
  return {
    status: 'pending',
    claim: null,
    error: null,
    attempts: doc.attempts >= MAX_ASSET_ATTEMPTS ? 0 : doc.attempts,
    updatedAtMs: nowMs,
  }
}
