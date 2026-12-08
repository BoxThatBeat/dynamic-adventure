import type { AdventureDoc, Character, Orientation, Room, TurnRecord } from '@adventure/shared'
import { useEffect, useMemo, useState } from 'react'
import { clipKey, clipSettled, lookupClip, useClipVersion } from '../lib/audio/clipCache'
import { decodeState, requestDecode, useDecodeVersion } from '../lib/preload'
import { REVEAL_TIMEOUT_MS, VEIL_DELAY_MS, chainSettled, openingClip, pendingThemeIds, readyUrl, sceneKey, scenePictures } from '../lib/sceneGate'
import { useSettings } from '../settings/settingsContext'
import type { AdventureLive } from './useAdventureLive'
import { useAssets } from './useAsset'
import { themeSettled, useThemeViews } from './useThemes'

/** What the game screen draws: the scene the player sees (held back while the next one loads). */
interface Snapshot {
  key: string
  /**
   * The adventure as it was when this scene was taken (M14): the fight controls, the header's
   * numbers, the hotbar, the journal and the end of the story all follow the scene on screen, so
   * nothing of the next scene (a fight with someone not drawn yet) shows before it.
   */
  adventure: AdventureDoc
  room: Room
  characters: Character[]
  fallen: Character[]
  /** Newest log entry that belongs to this scene. */
  maxN: number
}

export interface SceneGate {
  /** The first scene has been shown: the game screen replaces the loading screen. */
  revealed: boolean
  /**
   * The first scene has settled (or timed out) but is held back by `holdFirst` (M14: the player is
   * still reading the story's opening on the loading screen).
   */
  firstReady: boolean
  /** A new scene (room or cast) is loading behind the one on screen: inputs stay off meanwhile. */
  waiting: boolean
  /** Show the loading veil over the old scene (waiting for more than VEIL_DELAY_MS). */
  veil: boolean
  /** Share of the awaited things that have settled (0–1), for the loading screen. */
  progress: number
  /** The adventure of the scene on screen (held back with it while the next scene loads). */
  adventure: AdventureDoc | null
  room: Room | null
  characters: Character[]
  fallen: Character[]
  /** Log entries of the scene on screen (entries of the scene being loaded are held back). */
  turns: TurnRecord[]
  /** Input of the first held-back entry: the log keeps showing it as "being played". */
  heldInput: string | null
  /** Characters on screen whose picture has not settled (only after a timeout): no bubble for them yet. */
  unsettled: ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()

/**
 * The scene gate (M10; rules in lib/sceneGate.ts). Entering a room or a change of who is in it
 * keeps the previous scene on screen until the new one's background (for this orientation), every
 * sprite (decoded in the browser), the theme of whoever is present and the opening line's voice
 * clip (when those settings are on) have settled; then everything appears at once, and voices and
 * music start with it. The first scene of a session works the same way (plus the hotbar icons)
 * behind a full-screen loading screen. After REVEAL_TIMEOUT_MS the scene is shown anyway.
 */
export function useSceneGate({
  adventureId,
  live,
  orientation,
  readOpening,
  holdFirst = false,
}: {
  adventureId: string
  live: Pick<AdventureLive, 'status' | 'adventure' | 'room' | 'characters' | 'fallen' | 'castRoomId' | 'turns'>
  orientation: Orientation
  /** A brand-new adventure: its opening line is read, so the first screen waits for that clip too. */
  readOpening: boolean
  /** Keep the first scene back even once it has settled (M14: the intro on the loading screen waits for a tap). */
  holdFirst?: boolean
}): SceneGate {
  const { settings } = useSettings()
  const { adventure, room, characters, fallen, turns } = live
  const muted = settings.audio.muted
  const voices = settings.voice.characters && !muted
  const narration = settings.voice.narration && !muted
  const themesOn = settings.music.themes && !muted

  const [shown, setShown] = useState<Snapshot | null>(null)
  // The live data describes one consistent scene: the current room and its characters have loaded.
  const consistent = live.status === 'ready' && !!adventure && !!room && room.id === adventure.currentRoomId && live.castRoomId === room.id
  const targetKey = consistent ? sceneKey(room, characters) : null
  const newestN = turns.at(-1)?.n ?? -1
  const changing = !shown || targetKey === null || targetKey !== shown.key

  // Pictures of the scene being loaded (with the hotbar on the first screen) and of the one on screen.
  const target = consistent && changing ? scenePictures(room!, characters, orientation, shown ? null : adventure!.player.hotbar) : null
  const onScreen = shown && changing ? scenePictures(shown.room, shown.characters, orientation, null) : consistent ? scenePictures(room!, characters, orientation, null) : null
  const chains = [...(target ? [target.background, ...target.sprites.map((s) => s.chain), ...target.icons] : []), ...(onScreen?.sprites.map((s) => s.chain) ?? [])]
  const views = useAssets(chains.flat())
  const chainViews = useMemo(() => {
    let i = 0
    return chains.map((c) => views.slice(i, (i += c.length)))
    // `chains` is rebuilt every render; its ids are what `views` follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views])
  useDecodeVersion()
  const urls = [...new Set(views.flatMap((v) => readyUrl(v) ?? []))].join('\n')
  useEffect(() => {
    for (const u of urls.split('\n')) if (u) requestDecode(u)
  }, [urls])

  // Themes of the characters being met (when themes are on).
  const themeIds = consistent && changing && themesOn ? pendingThemeIds(room!, characters) : []
  const themeViews = useThemeViews(themeIds)

  // The opening line's voice clip (or narration) of what the new scene brings.
  const held = useMemo(() => (shown ? turns.filter((t) => t.n > shown.maxN) : readOpening ? turns : []), [turns, shown, readOpening])
  const clip = consistent && changing ? openingClip(adventureId, held, { voices, narration }) : null
  const clipId = clip ? clipKey(clip) : null
  useClipVersion()
  useEffect(() => {
    if (clip) void lookupClip(clip)
    // The request is identified by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId])

  const targetChains = target ? chainViews.slice(0, 1 + target.sprites.length + target.icons.length) : []
  const units = [
    ...targetChains.map((v) => chainSettled(v, decodeState)),
    ...themeIds.map((id) => themeSettled(themeViews[id])),
    ...(clipId ? [clipSettled(clipId)] : []),
  ]
  const settled = consistent && units.every(Boolean)
  const progress = units.length ? units.filter(Boolean).length / units.length : consistent ? 1 : 0

  // One waiting episode per scene left (or the very first one); the safety timeout ends it.
  const episode = shown ? `${shown.key}#${shown.maxN}` : 'first'
  const [timedOut, setTimedOut] = useState<string | null>(null)
  const [veilFor, setVeilFor] = useState<string | null>(null)
  const ready = consistent && (!changing || settled || timedOut === episode)
  const waiting = !ready && timedOut !== episode

  useEffect(() => {
    if (!waiting) return
    const t = setTimeout(() => setTimedOut(episode), REVEAL_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [waiting, episode])
  useEffect(() => {
    if (!waiting || !shown) return
    const t = setTimeout(() => setVeilFor(episode), VEIL_DELAY_MS)
    return () => clearTimeout(t)
  }, [waiting, shown, episode])

  // Take the live scene as the one on screen (adjusting state while rendering, React's pattern for
  // state derived from props): at once when nothing changed, else once settled or timed out.
  const holdingFirst = !shown && holdFirst
  if (
    ready &&
    !holdingFirst &&
    (!shown || shown.key !== targetKey || shown.adventure !== adventure || shown.room !== room || shown.characters !== characters || shown.fallen !== fallen || shown.maxN !== newestN)
  ) {
    setShown({ key: targetKey!, adventure: adventure!, room: room!, characters, fallen, maxN: newestN })
  }

  const shownTurns = useMemo(() => (waiting && shown ? turns.filter((t) => t.n <= shown.maxN) : turns), [waiting, shown, turns])
  const heldInput = waiting && shown ? (turns.find((t) => t.n > shown.maxN)?.input.text ?? null) : null

  // After a timeout, characters whose picture has not arrived get no speech bubble until it has.
  const onScreenChains = chainViews.slice(target ? 1 + target.sprites.length + target.icons.length : 0)
  const unsettledIds = (onScreen?.sprites ?? []).flatMap((s, i) => (onScreenChains[i] && !chainSettled(onScreenChains[i]!, decodeState) ? [s.characterId] : []))
  const unsettledKey = unsettledIds.join(',')
  const unsettled = useMemo(() => (unsettledKey ? new Set(unsettledKey.split(',')) : NONE), [unsettledKey])

  const holding = waiting && !!shown
  return {
    revealed: !!shown || (!waiting && !holdingFirst),
    firstReady: !shown && !waiting,
    waiting,
    veil: holding && veilFor === episode,
    progress,
    adventure: holding ? shown!.adventure : adventure,
    room: holding ? shown!.room : room,
    characters: holding ? shown!.characters : characters,
    fallen: holding ? shown!.fallen : fallen,
    turns: shownTurns,
    heldInput,
    unsettled,
  }
}
