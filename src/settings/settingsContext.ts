import { DEFAULT_SETTINGS, type PlayerSettings, type SettingsPatch } from '@adventure/shared'
import { createContext, useContext } from 'react'

/**
 * Player settings on the client (M8; M9 adds a settings screen on top of this).
 *
 *   const { settings, update, ready, error } = useSettings()
 *   settings.voice.characters          // typed, always complete (defaults filled in)
 *   await update({ voice: { narration: true } })   // optimistic; saved through `updateSettings`
 *
 * Stored per player at `users/{uid}/private/settings` (so settings follow the player across
 * devices) and cached in localStorage for an instant start and offline use. The provider lives
 * inside the auth gate (SettingsProvider.tsx). Without a provider (tests, signed-out screens)
 * the defaults are returned and `update` does nothing.
 */
export interface SettingsState {
  settings: PlayerSettings
  /** The stored settings have been read at least once (or the local copy is being used offline). */
  ready: boolean
  /** Last save failure, if any (the change was rolled back). */
  error: string | null
  /** A change is on its way to the server (M9: shown as "Saving…" on the settings screen). */
  saving?: boolean
  update: (patch: SettingsPatch) => Promise<void>
}

const FALLBACK: SettingsState = { settings: DEFAULT_SETTINGS, ready: true, error: null, update: async () => {} }

export const SettingsContext = createContext<SettingsState | null>(null)

export function useSettings(): SettingsState {
  return useContext(SettingsContext) ?? FALLBACK
}
