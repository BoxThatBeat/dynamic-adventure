import {
  GetAllowancesRequestSchema,
  UpdateSettingsRequestSchema,
  applySettingsPatch,
  normaliseSettings,
  type GetAllowancesResponse,
  type SettingsDoc,
  type UpdateSettingsResponse,
} from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { db } from '../firebase'
import { DAILY_IMAGE_LIMIT, DAILY_MUSIC_LIMIT, DAILY_TTS_LIMIT, DAILY_TURN_LIMIT } from '../config/limits'
import { usedToday } from '../game/quota'
import { enforceRateLimit, nextUtcMidnight, refs } from '../game/store'
import { parseInput, requireAuth } from './util'

/**
 * Player settings (M8, see shared/src/settings.ts). The doc `users/{uid}/private/settings` is
 * readable only by its owner and written only here: the patch is validated field by field,
 * merged onto the stored (normalised) settings and the complete object is written back.
 * Settings never raise a server cap; they only switch optional generation off or change
 * presentation.
 */
export const updateSettings = onCall<unknown, Promise<UpdateSettingsResponse>>(async (request) => {
  const uid = requireAuth(request)
  const input = parseInput(UpdateSettingsRequestSchema, request.data)
  await enforceRateLimit(uid, 'settings')
  const settings = await db().runTransaction(async (tx) => {
    const ref = refs.settings(uid)
    const snap = await tx.get(ref)
    const next: SettingsDoc = { ...applySettingsPatch(normaliseSettings(snap.data()), input.patch), updatedAtMs: Date.now() }
    tx.set(ref, next)
    return next
  })
  return { settings }
})

/**
 * The player's daily allowances, read-only (M9 settings screen). `users/{uid}` stays server-only
 * (it also holds rate-limit buckets), so the counters are read here instead of loosening rules.
 * The limits themselves are game rules in code; this only reports them.
 */
export const getAllowances = onCall<unknown, Promise<GetAllowancesResponse>>(async (request) => {
  const uid = requireAuth(request)
  parseInput(GetAllowancesRequestSchema, request.data ?? {})
  await enforceRateLimit(uid, 'allowances')
  const nowMs = Date.now()
  const user = await refs.user(uid).get()
  const used = usedToday(user.get('quota'), nowMs)
  const of = (n: number, limit: number) => ({ used: Math.min(n, limit), limit })
  return {
    turns: of(used.turns, DAILY_TURN_LIMIT),
    images: of(used.images, DAILY_IMAGE_LIMIT),
    voice: of(used.voice, DAILY_TTS_LIMIT),
    music: of(used.music, DAILY_MUSIC_LIMIT),
    resetsAtMs: nextUtcMidnight(nowMs),
  }
})
