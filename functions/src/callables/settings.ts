import { UpdateSettingsRequestSchema, applySettingsPatch, normaliseSettings, type SettingsDoc, type UpdateSettingsResponse } from '@adventure/shared'
import { onCall } from 'firebase-functions/v2/https'
import { db } from '../firebase'
import { enforceRateLimit, refs } from '../game/store'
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
