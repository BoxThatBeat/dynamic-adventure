import { z } from 'zod'
import { PresetSchema } from './game/state'

/**
 * Player settings (M8 module, M9 screen). One typed object with defaults, stored per player at
 * `users/{uid}/private/settings` (only that player may read it; rules allow no client writes)
 * and changed through the `updateSettings` callable, so a setting follows the player across
 * devices. The client keeps a localStorage copy for an instant start and offline use.
 *
 * Adding a setting:
 *   1. add the field with its default to a section schema below (or add a new section to
 *      PlayerSettingsSchema + DEFAULT_SETTINGS + SettingsPatchSchema);
 *   2. use it: `settings.<section>.<field>` on the client (useSettings) or the server
 *      (normaliseSettings of the stored doc). Older stored docs need no migration: every missing
 *      or invalid field falls back to its default on its own.
 * Settings may only switch optional generation off or change presentation: server-side caps,
 * rate limits and game rules always stay in code and are never exposed here.
 */

const volume = z.number().min(0).max(1)

export const AudioSettingsSchema = z.object({
  /** Silences every sound the game makes (voices and themes). */
  muted: z.boolean(),
  /** 0..1, multiplied into every channel's own volume. */
  masterVolume: volume,
  /** Pause voices and music while the app is in the background (another tab/app, screen off). */
  pauseInBackground: z.boolean(),
})

export const VoiceSettingsSchema = z.object({
  /** Read characters' speech-bubble lines aloud (Gemini TTS). On by default (user decision, M8). When off, no clip is generated. */
  characters: z.boolean(),
  /** Also read the narration (longer clips, more cost). When off, no clip is generated. */
  narration: z.boolean(),
  /** 0..1 speech volume. */
  volume,
})

export const MusicSettingsSchema = z.object({
  /**
   * Character themes (M9, Lyria). On by default (user decision, 2026-12-06). When off, nothing
   * is played AND the server requests no new theme for this player (nothing is paid for).
   */
  themes: z.boolean(),
  /** 0..1 theme volume (themes sit under voices, and duck further while someone speaks). */
  volume,
})

export const TEXT_SIZES = ['small', 'medium', 'large', 'xlarge'] as const
export const MOTION_PREFERENCES = ['system', 'reduce'] as const
export const HOTSPOT_STYLES = ['tap', 'outlined'] as const

export const DisplaySettingsSchema = z.object({
  /** Root font size (the whole UI scales with it). */
  textSize: z.enum(TEXT_SIZES),
  /** 'system' follows the device's reduced-motion setting; 'reduce' always tones motion down. */
  motion: z.enum(MOTION_PREFERENCES),
  /** Opacity of the story sheet over the scene on phones (0.6 lets more of the picture through). */
  panelOpacity: z.number().min(0.6).max(1),
  /** Dice cards (rolls, modifiers, hits) in the story log. */
  showDice: z.boolean(),
  // (M11: `showTension` is gone with the tension meter; tension is internal to the engine. Stored
  // docs that still hold it parse fine: normaliseSettings ignores unknown fields.)
  /** Hotspots: hidden until found (hover / tap twice / Look), or always outlined. */
  hotspots: z.enum(HOTSPOT_STYLES),
})

export const PlaySettingsSchema = z.object({
  /** Ask "Drop it here?" before dropping an item. */
  confirmDrop: z.boolean(),
  /** Scroll the story log to the newest entry when one arrives. */
  autoScroll: z.boolean(),
  /** Setting pre-selected on the new-adventure screen. */
  defaultPreset: PresetSchema,
})

/**
 * Optional picture generation (only ever reduces spending). When off, the story still records the
 * change as text (the storyteller and the log see it) but no paid image edit is requested.
 */
export const GenerationSettingsSchema = z.object({
  /** The automatic "wounded" sprite edit when a character drops to half health. */
  woundedSprites: z.boolean(),
  /** Room picture edits (scorch marks, collapsed walls, ...). */
  sceneEdits: z.boolean(),
  /** Character picture edits (new armour, disguises, scars). */
  appearanceEdits: z.boolean(),
})

export const PlayerSettingsSchema = z.object({
  audio: AudioSettingsSchema,
  voice: VoiceSettingsSchema,
  music: MusicSettingsSchema,
  display: DisplaySettingsSchema,
  play: PlaySettingsSchema,
  generation: GenerationSettingsSchema,
})
export type PlayerSettings = z.infer<typeof PlayerSettingsSchema>
export type SettingsSection = keyof PlayerSettings

/** Defaults: themes on, character voice on, narration voice off, everything else as shipped in M8. */
export const DEFAULT_SETTINGS: PlayerSettings = {
  audio: { muted: false, masterVolume: 1, pauseInBackground: true },
  voice: { characters: true, narration: false, volume: 1 },
  music: { themes: true, volume: 0.5 },
  display: { textSize: 'medium', motion: 'system', panelOpacity: 0.85, showDice: true, hotspots: 'tap' },
  play: { confirmDrop: true, autoScroll: true, defaultPreset: 'fantasy' },
  generation: { woundedSprites: true, sceneEdits: true, appearanceEdits: true },
}

const SECTION_SCHEMAS = PlayerSettingsSchema.shape
export const SETTINGS_SECTIONS = Object.keys(SECTION_SCHEMAS) as SettingsSection[]

/** A fresh deep copy of the defaults. */
export function defaultSettings(): PlayerSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as PlayerSettings
}

/**
 * Stored (possibly older or partial) settings → a complete, valid object. Each field falls back
 * to its default on its own, so one bad value never resets the rest, and docs written before a
 * field existed simply get its default.
 */
export function normaliseSettings(raw: unknown): PlayerSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = defaultSettings() as unknown as Record<string, Record<string, unknown>>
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
    music: MusicSettingsSchema.partial().strict().optional(),
    // `showTension` (removed in M11) is still accepted from older clients and ignored.
    display: DisplaySettingsSchema.partial().extend({ showTension: z.boolean().optional() }).strict().optional(),
    play: PlaySettingsSchema.partial().strict().optional(),
    generation: GenerationSettingsSchema.partial().strict().optional(),
  })
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>

/** The patch that puts every setting back to its default ("Reset to defaults"). */
export function resetPatch(): SettingsPatch {
  return defaultSettings()
}

export function applySettingsPatch(settings: PlayerSettings, patch: SettingsPatch): PlayerSettings {
  const next = JSON.parse(JSON.stringify(settings)) as Record<string, Record<string, unknown>>
  for (const [section, fields] of Object.entries(patch)) {
    if (fields && next[section]) Object.assign(next[section]!, fields)
  }
  return normaliseSettings(next)
}

/**
 * What the server's picture pipeline may draw for this player (engine option, see
 * shared/src/game/engine.ts EngineOptions.draw).
 */
export function drawOptionsOf(settings: PlayerSettings): { wounded: boolean; scenes: boolean; appearance: boolean } {
  return { wounded: settings.generation.woundedSprites, scenes: settings.generation.sceneEdits, appearance: settings.generation.appearanceEdits }
}

/** Stored at `users/{uid}/private/settings`. */
export const SettingsDocSchema = PlayerSettingsSchema.extend({ updatedAtMs: z.number() })
export type SettingsDoc = z.infer<typeof SettingsDocSchema>
