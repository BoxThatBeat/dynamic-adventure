import { spokenLines, type TurnRecord } from '@adventure/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { speakLine } from '../api'
import { audioEngine } from '../lib/audio/engine'
import { SpeechQueue, type ClipLookup, type SpeechItem } from '../lib/audio/speechQueue'
import type { SpeechLine } from '../lib/dialogue'
import { useSettings } from '../settings/settingsContext'

/**
 * Character voices (M8): when the setting is on (the default), each new story entry's speech
 * lines are read aloud in order (narration first when that setting is on too), one clip at a
 * time through the shared audio engine's "speech" channel. Bubbles get play/stop through
 * `play(line)` / `stop()`. Old entries are never replayed on opening a save; a room change
 * stops lines of earlier entries; leaving the screen stops everything. Clips are fetched with
 * `speakLine` and never block a turn. Over the daily voice cap the reader goes quiet and gives
 * one calm note (`limitNote`) instead of errors.
 */

export interface VoiceReader {
  /** Key of the line playing (or being fetched): `${n}:${characterId}` / `${n}:narration`. */
  playingKey: string | null
  /** Character voices are switched on (and not muted). */
  enabled: boolean
  play: (line: SpeechLine) => void
  stop: () => void
  /** Set once the daily voice cap is reached (quiet, informational). */
  limitNote: string | null
}

export const narrationKey = (n: number) => `${n}:narration`
const entryOf = (key: string) => Number(key.split(':')[0])

function lookupFrom(res: Awaited<ReturnType<typeof speakLine>>): ClipLookup {
  if (res.status === 'ready' && res.url) return { kind: 'url', url: res.url }
  if (res.status === 'daily_limit') return { kind: 'limit', resetsAtMs: res.resetsAtMs }
  return { kind: 'none' }
}

export function limitNoteFor(resetsAtMs: number | null): string {
  const when = resetsAtMs ? new Date(resetsAtMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
  return `Voices are resting for today (daily voice limit reached). The story goes on in text${when ? `; voices return at ${when}` : ''}.`
}

export function useVoiceReader({
  adventureId,
  turns,
  ready,
  roomId,
  readOpening = false,
}: {
  adventureId: string
  turns: readonly TurnRecord[]
  ready: boolean
  roomId: string | null
  /** A brand-new adventure: read its opening entry too (normally nothing on screen at load is read). */
  readOpening?: boolean
}): VoiceReader {
  const { settings } = useSettings()
  const enabled = settings.voice.characters && !settings.audio.muted
  const narration = settings.voice.narration && !settings.audio.muted
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const [limitNote, setLimitNote] = useState<string | null>(null)
  const [queue] = useState(() => {
    const channel = audioEngine.channel('speech')
    return new SpeechQueue(
      { play: (url) => channel.play(url), stop: () => channel.stop() },
      {
        onChange: setPlayingKey,
        onLimit: (resetsAtMs) => setLimitNote(limitNoteFor(resetsAtMs)),
      },
    )
  })

  useEffect(() => audioEngine.channel('speech').setVolume(settings.voice.volume), [settings.voice.volume])

  const lineItem = useCallback(
    (n: number, characterId: string): SpeechItem => ({
      key: `${n}:${characterId}`,
      resolve: async () => lookupFrom(await speakLine({ kind: 'line', adventureId, n, characterId })),
    }),
    [adventureId],
  )

  // Entry number on screen when the log loaded: nothing at or before it is read automatically.
  // lastQueued: null until the log loaded, then the newest entry already queued (or skipped).
  const lastQueued = useRef<number | null>(null)
  const newest = turns.at(-1) ?? null
  useEffect(() => {
    if (!ready) return
    if (lastQueued.current === null) {
      lastQueued.current = readOpening ? -1 : (newest?.n ?? -1)
      if (!readOpening) return
    }
    if (!newest || newest.n <= lastQueued.current) return
    const after = lastQueued.current
    const fresh = turns.filter((t) => t.n > after && t.input.kind !== 'action')
    lastQueued.current = newest.n
    if (limitNote || (!enabled && !narration)) return
    const items: SpeechItem[] = []
    for (const t of fresh) {
      if (narration && t.narration.trim()) {
        items.push({ key: narrationKey(t.n), resolve: async () => lookupFrom(await speakLine({ kind: 'narration', adventureId, n: t.n })) })
      }
      if (enabled) for (const l of spokenLines(t)) items.push(lineItem(t.n, l.characterId))
    }
    if (items.length) queue.enqueue(items)
  }, [ready, newest, turns, enabled, narration, adventureId, lineItem, queue, readOpening, limitNote])

  // Walking into another room: stop lines of earlier entries (the newest entry's lines stay).
  const newestN = newest?.n ?? -1
  const newestRef = useRef(newestN)
  useEffect(() => {
    newestRef.current = newestN
  }, [newestN])
  useEffect(() => {
    queue.retain((key) => entryOf(key) >= newestRef.current)
  }, [roomId, queue])

  // Switched off or muted: stop at once.
  useEffect(() => {
    if (!enabled && !narration) queue.stop()
  }, [enabled, narration, queue])

  // Leaving the game screen.
  useEffect(() => () => queue.stop(), [queue])

  const play = useCallback(
    (line: SpeechLine) => {
      if (!settings.voice.characters) return
      queue.playNow(lineItem(line.n, line.characterId))
    },
    [queue, lineItem, settings.voice.characters],
  )
  const stop = useCallback(() => queue.stop(), [queue])

  return { playingKey, enabled, play, stop, limitNote }
}
