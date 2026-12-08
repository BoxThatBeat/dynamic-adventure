import { DAILY_IMAGE_LIMIT, DAILY_MUSIC_LIMIT, DAILY_STORYBOOK_LIMIT, DAILY_TTS_LIMIT, DAILY_TURN_LIMIT } from '../config/limits'

/** `users/{uid}.quota`: LLM-backed actions taken on one UTC day. */
export interface TurnQuota {
  day: string
  turns: number
}

export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

function readQuota(raw: unknown): TurnQuota | null {
  if (!raw || typeof raw !== 'object') return null
  const q = raw as Partial<TurnQuota>
  return typeof q.day === 'string' && typeof q.turns === 'number' ? { day: q.day, turns: q.turns } : null
}

/** Count one more turn today, or report that the daily limit is reached. Resets each UTC day. */
export function consumeQuota(
  raw: unknown,
  nowMs: number,
  limit = DAILY_TURN_LIMIT,
): { ok: true; quota: TurnQuota } | { ok: false; quota: TurnQuota } {
  const day = utcDay(nowMs)
  const current = readQuota(raw)
  const used = current && current.day === day ? current.turns : 0
  if (used >= limit) return { ok: false, quota: { day, turns: used } }
  return { ok: true, quota: { day, turns: used + 1 } }
}

/** Give one turn back (failed turn). Only refunds within the same day. */
export function refundQuota(raw: unknown, day: string): TurnQuota | null {
  const current = readQuota(raw)
  if (!current || current.day !== day || current.turns <= 0) return null
  return { day, turns: current.turns - 1 }
}

// ---------------------------------------------------------------- images (M3)

/** `users/{uid}.quota.images`: new images (cache misses) caused on one UTC day. */
export interface ImageQuota {
  day: string
  count: number
}

function readImageQuota(raw: unknown): ImageQuota | null {
  if (!raw || typeof raw !== 'object') return null
  const images = (raw as { images?: Partial<ImageQuota> }).images
  return images && typeof images.day === 'string' && typeof images.count === 'number' ? { day: images.day, count: images.count } : null
}

/** Images still allowed today for a raw `users/{uid}.quota` value. */
export function imagesLeft(raw: unknown, nowMs: number, limit = DAILY_IMAGE_LIMIT): number {
  const day = utcDay(nowMs)
  const current = readImageQuota(raw)
  return Math.max(0, limit - (current && current.day === day ? current.count : 0))
}

/**
 * Grant up to `wanted` new images today. Returns how many were granted and the quota to store
 * (`null` when nothing changes). Resets each UTC day.
 */
export function allocateImages(
  raw: unknown,
  nowMs: number,
  wanted: number,
  limit = DAILY_IMAGE_LIMIT,
): { granted: number; quota: ImageQuota | null } {
  const day = utcDay(nowMs)
  const current = readImageQuota(raw)
  const used = current && current.day === day ? current.count : 0
  const granted = Math.max(0, Math.min(wanted, limit - used))
  return { granted, quota: granted > 0 ? { day, count: used + granted } : null }
}

// ---------------------------------------------------------------- voices (M8)

/** `users/{uid}.quota.tts`: voice units used on one UTC day (see DAILY_TTS_LIMIT). */
export interface TtsQuota {
  day: string
  count: number
}

function readTtsQuota(raw: unknown): TtsQuota | null {
  if (!raw || typeof raw !== 'object') return null
  const tts = (raw as { tts?: Partial<TtsQuota> }).tts
  return tts && typeof tts.day === 'string' && typeof tts.count === 'number' ? { day: tts.day, count: tts.count } : null
}

/** Take `units` voice units today, all or nothing. `quota` is what to store when granted. */
export function allocateTts(raw: unknown, nowMs: number, units: number, limit = DAILY_TTS_LIMIT): { granted: boolean; quota: TtsQuota } {
  const day = utcDay(nowMs)
  const current = readTtsQuota(raw)
  const used = current && current.day === day ? current.count : 0
  if (used + units > limit) return { granted: false, quota: { day, count: used } }
  return { granted: true, quota: { day, count: used + units } }
}

/** Give voice units back after a failed clip (same UTC day only). */
export function refundTts(raw: unknown, day: string, units: number): TtsQuota | null {
  const current = readTtsQuota(raw)
  if (!current || current.day !== day || current.count <= 0) return null
  return { day, count: Math.max(0, current.count - units) }
}

// ---------------------------------------------------------------- character themes (M9)

/** `users/{uid}.quota.music`: new character themes caused on one UTC day. */
export interface MusicQuota {
  day: string
  count: number
}

function readCounter(raw: unknown, key: 'images' | 'tts' | 'music' | 'storybooks'): { day: string; count: number } | null {
  if (!raw || typeof raw !== 'object') return null
  const c = (raw as Record<string, Partial<MusicQuota> | undefined>)[key]
  return c && typeof c.day === 'string' && typeof c.count === 'number' ? { day: c.day, count: c.count } : null
}

/** Grant up to `wanted` new themes today (see allocateImages). */
export function allocateMusic(raw: unknown, nowMs: number, wanted: number, limit = DAILY_MUSIC_LIMIT): { granted: number; quota: MusicQuota | null } {
  const day = utcDay(nowMs)
  const current = readCounter(raw, 'music')
  const used = current && current.day === day ? current.count : 0
  const granted = Math.max(0, Math.min(wanted, limit - used))
  return { granted, quota: granted > 0 ? { day, count: used + granted } : null }
}

// ---------------------------------------------------------------- storybooks (M15)

/** `users/{uid}.quota.storybooks`: new storybooks written on one UTC day. */
export interface StorybookQuota {
  day: string
  count: number
}

/** Take one storybook for today, or report the daily limit. `quota` is what to store when granted. */
export function allocateStorybook(raw: unknown, nowMs: number, limit = DAILY_STORYBOOK_LIMIT): { granted: boolean; quota: StorybookQuota } {
  const day = utcDay(nowMs)
  const current = readCounter(raw, 'storybooks')
  const used = current && current.day === day ? current.count : 0
  if (used >= limit) return { granted: false, quota: { day, count: used } }
  return { granted: true, quota: { day, count: used + 1 } }
}

/** Give a storybook back after a failed model call (same UTC day only). */
export function refundStorybook(raw: unknown, day: string): StorybookQuota | null {
  const current = readCounter(raw, 'storybooks')
  if (!current || current.day !== day || current.count <= 0) return null
  return { day, count: current.count - 1 }
}

/** Used today, per daily counter, for a raw `users/{uid}.quota` (settings screen, M9). */
export function usedToday(raw: unknown, nowMs: number): { turns: number; images: number; voice: number; music: number } {
  const day = utcDay(nowMs)
  const turns = readQuota(raw)
  const count = (key: 'images' | 'tts' | 'music') => {
    const c = readCounter(raw, key)
    return c && c.day === day ? c.count : 0
  }
  return { turns: turns && turns.day === day ? turns.turns : 0, images: count('images'), voice: count('tts'), music: count('music') }
}
