import { themeIsCurrent, type Character, type TurnRecord } from '@adventure/shared'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { usingEmulators } from '../firebase'
import { audioEngine } from '../lib/audio/engine'
import { THEME_PRIORITY, ThemePlayer, type ThemeCandidate, type ThemeEngineLike, type ThemeSnapshot } from '../lib/audio/themePlayer'
import { currentSpeech } from '../lib/dialogue'
import { useSettings } from '../settings/settingsContext'
import { useThemeUrls } from './useThemes'

/** The page's audio engine seen through the theme player's small interface. */
const engineView: ThemeEngineLike = {
  get unlocked() {
    return audioEngine.unlocked
  },
  channel: () => audioEngine.channel('music'),
  speaking: () => audioEngine.has('speech') && !!audioEngine.channel('speech').playing && !audioEngine.channel('speech').suspended,
  subscribe: (l) => audioEngine.subscribe(l),
}

/** Priority of a character's theme (see themePlayer.ts rules). */
export function themePriority(c: Pick<Character, 'role'>, spokeJustNow: boolean): number {
  return THEME_PRIORITY[c.role] + (spokeJustNow ? THEME_PRIORITY.spokeBonus : 0)
}

/**
 * Candidates for the theme player from what is on screen: characters present with a theme (URL
 * stored on the character, or resolved from `themes/{id}` once generated). In a fight only the
 * fighters' themes may play.
 */
export function themeCandidates(
  characters: readonly Character[],
  resolved: Record<string, string>,
  opts: { fighting: ReadonlySet<string> | null; spoke: ReadonlySet<string> },
): ThemeCandidate[] {
  return characters
    // M14: only themes of the current pipeline (short stings); a 30 s loop from before is never played.
    .filter((c) => c.status === 'active' && themeIsCurrent(c))
    .filter((c) => !opts.fighting || opts.fighting.has(c.id))
    .map((c) => ({
      characterId: c.id,
      url: c.themeSongUrl ?? (c.themeId ? (resolved[c.themeId] ?? null) : null),
      priority: themePriority(c, opts.spoke.has(c.id)),
      order: c.createdTurn,
    }))
}

/**
 * Character themes in the game screen (M9). Feeds the theme player with who is present, whose
 * theme is ready, fights and the end of the story; the settings decide on/off and volume.
 */
export function useThemeMusic({
  characters,
  turns,
  fighting,
  ended,
}: {
  /** Characters in the player's current room. */
  characters: readonly Character[]
  turns: readonly TurnRecord[]
  /** Ids of characters in the current fight (null: no fight). */
  fighting: ReadonlySet<string> | null
  ended: boolean
}): ThemeSnapshot {
  const { settings } = useSettings()
  const [player] = useState(() => new ThemePlayer(engineView))
  const snapshot = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => JSON.stringify(player.snapshot()),
    () => '{}',
  )
  const pendingIds = useMemo(() => characters.flatMap((c) => (themeIsCurrent(c) && !c.themeSongUrl ? [c.themeId!] : [])), [characters])
  const resolved = useThemeUrls(settings.music.themes ? pendingIds : [])
  const spoke = useMemo(() => new Set(currentSpeech(turns).map((l) => l.characterId)), [turns])
  const enabled = settings.music.themes && !settings.audio.muted && !ended

  useEffect(() => audioEngine.channel('music').setVolume(settings.music.volume), [settings.music.volume])

  useEffect(() => {
    player.update({
      present: characters.filter((c) => c.status === 'active').map((c) => c.id),
      candidates: themeCandidates(characters, resolved, { fighting, spoke }),
      enabled,
    })
  }, [player, characters, resolved, fighting, spoke, enabled])

  useEffect(() => player.connect(), [player])

  // Test hook for the emulator browser drive (headless audio cannot be heard): never in production.
  useEffect(() => {
    if (!usingEmulators) return
    const w = window as unknown as { __fyoaThemes?: unknown }
    w.__fyoaThemes = { player, engine: audioEngine }
    return () => {
      if (w.__fyoaThemes && (w.__fyoaThemes as { player: unknown }).player === player) delete w.__fyoaThemes
    }
  }, [player])

  return JSON.parse(snapshot) as ThemeSnapshot
}
