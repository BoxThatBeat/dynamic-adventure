import { describe, expect, it } from 'vitest'
import { ASSET_CLAIM_TTL_MS, ASSET_RETRY_COOLDOWN_MS, DAILY_IMAGE_LIMIT, MAX_ASSET_ATTEMPTS } from '../config/limits'
import { allocateImages, imagesLeft } from '../game/quota'
import { claimIsStale, retryDecision, revivePatch } from './lifecycle'

const NOW = Date.UTC(2026, 11, 6, 12)
const doc = (status: 'pending' | 'waiting' | 'generating' | 'ready' | 'failed' | 'deferred', over = {}) => ({
  status,
  claim: null as { token: string; atMs: number } | null,
  attempts: 1,
  updatedAtMs: NOW - 1000,
  ...over,
})

describe('asset retry rules', () => {
  it('only failed, deferred and abandoned assets are revived', () => {
    expect(retryDecision(doc('ready'), NOW)).toBe('busy')
    expect(retryDecision(doc('pending'), NOW)).toBe('busy')
    expect(retryDecision(doc('waiting'), NOW)).toBe('busy')
    expect(retryDecision(doc('deferred'), NOW)).toBe('revive')
    expect(retryDecision(doc('failed'), NOW)).toBe('revive')
    expect(retryDecision(doc('generating', { claim: { token: 't', atMs: NOW - 1000 } }), NOW)).toBe('busy')
    const stale = doc('generating', { claim: { token: 't', atMs: NOW - ASSET_CLAIM_TTL_MS - 1 } })
    expect(claimIsStale(stale, NOW)).toBe(true)
    expect(retryDecision(stale, NOW)).toBe('revive')
  })

  it('a pending asset no trigger picked up is re-queued for free once stale (M8)', () => {
    expect(retryDecision(doc('pending', { updatedAtMs: NOW - ASSET_CLAIM_TTL_MS - 1 }), NOW)).toBe('requeue')
    expect(retryDecision(doc('pending', { updatedAtMs: NOW - 1000 }), NOW)).toBe('busy')
  })

  it('bounds failed retries, then allows them again after the cooldown with attempts reset', () => {
    const spent = doc('failed', { attempts: MAX_ASSET_ATTEMPTS })
    expect(retryDecision(spent, NOW)).toBe('exhausted')
    const later = NOW - 1000 + ASSET_RETRY_COOLDOWN_MS
    expect(retryDecision(spent, later)).toBe('revive')
    expect(revivePatch(spent, later)).toMatchObject({ status: 'pending', attempts: 0, claim: null, error: null })
    expect(revivePatch(doc('failed', { attempts: 1 }), NOW).attempts).toBe(1)
  })
})

describe('daily image quota', () => {
  it('grants up to the limit per UTC day and counts only what was granted', () => {
    expect(allocateImages(undefined, NOW, 3)).toEqual({ granted: 3, quota: { day: '2026-12-06', count: 3 } })
    const nearly = { day: '2026-12-06', turns: 9, images: { day: '2026-12-06', count: DAILY_IMAGE_LIMIT - 2 } }
    expect(allocateImages(nearly, NOW, 5)).toEqual({ granted: 2, quota: { day: '2026-12-06', count: DAILY_IMAGE_LIMIT } })
    expect(allocateImages({ images: { day: '2026-12-06', count: DAILY_IMAGE_LIMIT } }, NOW, 1)).toEqual({ granted: 0, quota: null })
    expect(allocateImages({ images: { day: '2026-12-05', count: DAILY_IMAGE_LIMIT } }, NOW, 1).granted).toBe(1)
    expect(allocateImages(undefined, NOW, 0)).toEqual({ granted: 0, quota: null })
    expect(imagesLeft(nearly, NOW)).toBe(2)
  })
})
