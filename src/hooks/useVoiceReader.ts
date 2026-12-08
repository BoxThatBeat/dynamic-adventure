import { spokenLines, type TurnRecord } from '@adventure/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { audioEngine } from '../lib/audio/engine'
import { lookupClip } from '../lib/audio/clipCache'
import { SpeechQueue, type SpeechItem } from '../lib/audio/speechQueue'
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
  /**
   * M14: lines whose bubble waits for its voice: they will be read aloud and their clip has not
   * started yet. A bubble appears the moment its voice starts, or as soon as it is clear it will
   * not (no clip, failure, autoplay refused, limit, timeout). Empty with voices off.
   */
  waiting: (line: { key: string; n: number }) => boolean
}

export const narrationKey = (n: number) => `${n}:narration`
const entryOf = (key: string) => Number(key.split(':')[0])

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
  // M14: keys queued for reading whose clip has not started (their bubbles wait).
  const [held, setHeld] = useState<ReadonlySet<string>>(NO_KEYS)
  const [queue] = useState(() => {
    const channel = audioEngine.channel('speech')
    return new SpeechQueue(
      { play: (url, onStart) => channel.play(url, { onStart }), stop: () => channel.stop() },
      {
        onChange: setPlayingKey,
        onLimit: (resetsAtMs) => setLimitNote(limitNoteFor(resetsAtMs)),
        onReveal: (key) =>
          setHeld((cur) => {
            if (!cur.has(key)) return cur
            const next = new Set(cur)
            next.delete(key)
            return next
          }),
      },
    )
  })

  useEffect(() => audioEngine.channel('speech').setVolume(settings.voice.volume), [settings.voice.volume])

  const lineItem = useCallback(
    (n: number, characterId: string): SpeechItem => ({
      key: `${n}:${characterId}`,
      // Shared with the scene gate (M10): the opening line of a new scene was fetched while it loaded.
      resolve: () => lookupClip({ kind: 'line', adventureId, n, characterId }),
    }),
    [adventureId],
  )

  // Entry number on screen when the log loaded: nothing at or before it is read automatically.
  // queuedN: null until the log is ready, then the newest entry already queued (or skipped). It is
  // state, not a ref, so a render can tell which lines are about to be queued (M14: their bubbles
  // wait from the very first frame, not only once the effect below has run).
  const newest = turns.at(-1) ?? null
  const [queuedN, setQueuedN] = useState<number | null>(null)
  // The entries to hand to the queue next (decided during render, enqueued by the effect below).
  const [batch, setBatch] = useState<{ items: SpeechItem[] } | null>(null)
  if (ready && queuedN === null) setQueuedN(readOpening ? -1 : (newest?.n ?? -1))
  else if (ready && queuedN !== null && newest && newest.n > queuedN) {
    const fresh = turns.filter((t) => t.n > queuedN && t.input.kind !== 'action')
    setQueuedN(newest.n)
    const items: SpeechItem[] = []
    if (!limitNote) {
      for (const t of fresh) {
        if (narration && t.narration.trim()) {
          items.push({ key: narrationKey(t.n), resolve: () => lookupClip({ kind: 'narration', adventureId, n: t.n }) })
        }
        if (enabled) for (const l of spokenLines(t)) items.push(lineItem(t.n, l.characterId))
      }
    }
    if (items.length) {
      // Held before enqueue: a clip that fails at once reveals its key inside enqueue().
      const keys = items.map((i) => i.key)
      setHeld((cur) => new Set([...cur, ...keys]))
      setBatch({ items })
    } else if (enabled) {
      // Nothing will be read for these entries (e.g. a fight action): their bubbles show at once.
      const shown = new Set(fresh.flatMap((t) => spokenLines(t).map((l) => `${t.n}:${l.characterId}`)))
      if (shown.size) setHeld((cur) => (cur.size ? new Set([...cur].filter((k) => !shown.has(k))) : cur))
    }
  }
  useEffect(() => {
    if (!batch) return
    queue.enqueue(batch.items)
    // A key that was already playing is skipped by enqueue(): release its hold.
    queue.confirm(batch.items.map((i) => i.key))
  }, [batch, queue])

  // Walking into another room: stop lines of earlier entries (the newest entry's lines stay).
  const newestN = newest?.n ?? -1
  const newestRef = useRef(newestN)
  useEffect(() => {
    newestRef.current = newestN
  }, [newestN])
  useEffect(() => {
    queue.retain((key) => entryOf(key) >= newestRef.current)
  }, [roomId, queue])

  // Switched off or muted: stop at once (every waiting bubble shows).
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

  const waiting = useCallback(
    (line: { key: string; n: number }) => {
      if (!enabled || limitNote || queuedN === null) return false
      // Not queued yet (the effect runs after this render), or queued and not started.
      return line.n > queuedN || held.has(line.key)
    },
    [enabled, limitNote, queuedN, held],
  )

  return { playingKey, enabled, play, stop, limitNote, waiting }
}

const NO_KEYS: ReadonlySet<string> = new Set()
