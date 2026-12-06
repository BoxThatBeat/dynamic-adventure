import { z } from 'zod'

/**
 * Player settings (M8; M9 adds more sections). One typed object with defaults, stored per
 * player at `users/{uid}/private/settings` (only that player may read it; rules allow no client
 * writes) and changed through the `updateSettings` callable, so a setting follows the player
 * across devices. The client keeps a localStorage copy for an instant start and offline use.
 *
 * Adding a setting (M9):
 *   1. add the field with its default to a section schema below (or add a new section to
 *      SETTINGS_SECTIONS + PlayerSettingsSchema + DEFAULT_SETTINGS);
 *   2. nothing else: `normaliseSettings` fills defaults into older stored docs, the patch schema
 *      is derived, and `useSettings()` on the client returns the new field.
 * Settings may only switch optional generation off or change presentation: server-side caps
 * and rules always stay in code.
 */

const volume = z.number().min(0).max(1)

export const AudioSettingsSchema = z.object({
  /** Silences every sound the game makes (speech now, music in M9). */
  muted: z.boolean(),
  /** 0..1, multiplied into every channel's own volume. */
  masterVolume: volume,
})

export const VoiceSettingsSchema = z.object({
  /** Read characters' speech-bubble lines aloud (Gemini TTS). On by default (user decision, M8). */
  characters: z.boolean(),
  /** Also read the narration (longer clips, more cost). */
  narration: z.boolean(),
  /** 0..1 speech volume. */
  volume,
})

export const PlayerSettingsSchema = z.object({
  audio: AudioSettingsSchema,
  voice: VoiceSettingsSchema,
})
export type PlayerSettings = z.infer<typeof PlayerSettingsSchema>
export type SettingsSection = keyof PlayerSettings

export const DEFAULT_SETTINGS: PlayerSettings = {
  audio: { muted: false, masterVolume: 1 },
  voice: { characters: true, narration: false, volume: 1 },
}

const SECTION_SCHEMAS = PlayerSettingsSchema.shape
export const SETTINGS_SECTIONS = Object.keys(SECTION_SCHEMAS) as SettingsSection[]

/**
 * Stored (possibly older or partial) settings → a complete, valid object. Each field falls back
 * to its default on its own, so one bad value never resets the rest.
 */
export function normaliseSettings(raw: unknown): PlayerSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Record<string, Record<string, unknown>>
  for (const section of SETTINGS_SECTIONS) {
    const stored = src[section]
    if (!stored || typeof stored !== 'object') continue
    const shape = SECTION_SCHEMAS[section].shape as Record<string, z.ZodType>
    for (const [field, schema] of Object.entries(shape)) {
      const value = (stored as Record<string, unknown>)[field]
      if (value !== undefined && schema.safeParse(value).success) out[section]![field] = value
    }
  }
  return out as unknown as PlayerSettings
}

/** A partial change: any subset of fields of any sections. Unknown keys are rejected. */
export const SettingsPatchSchema = z
  .object({
    audio: AudioSettingsSchema.partial().strict().optional(),
    voice: VoiceSettingsSchema.partial().strict().optional(),
  })
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>

export function applySettingsPatch(settings: PlayerSettings, patch: SettingsPatch): PlayerSettings {
  const next = JSON.parse(JSON.stringify(settings)) as Record<string, Record<string, unknown>>
  for (const [section, fields] of Object.entries(patch)) {
    if (fields && next[section]) Object.assign(next[section]!, fields)
  }
  return normaliseSettings(next)
}

/** Stored at `users/{uid}/private/settings`. */
export const SettingsDocSchema = PlayerSettingsSchema.extend({ updatedAtMs: z.number() })
export type SettingsDoc = z.infer<typeof SettingsDocSchema>
