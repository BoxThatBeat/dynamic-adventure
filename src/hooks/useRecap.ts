import {
  ADVENTURE_SUBCOLLECTIONS,
  COLLECTIONS,
  CharacterSchema,
  RoomSchema,
  TurnRecordSchema,
  adventureStats,
  endingEntry,
  selectKeyScenes,
  type AdventureDoc,
  type AdventureStats,
  type Character,
  type KeyScene,
  type Room,
  type TurnRecord,
} from '@adventure/shared'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'
import { db } from '../firebase'
import { errorText } from '../lib/errors'

/**
 * The whole story of a finished adventure, read once (M7): every log entry, room and character.
 * The live game view only keeps the last 60 log entries; the end screen's stats and the
 * postcard's key scenes need all of them. A finished adventure never changes, so the result is
 * cached per adventure and log length for the session.
 */

export interface RecapData {
  turns: TurnRecord[]
  rooms: Record<string, Room>
  characters: Record<string, Character>
}

export interface Recap extends RecapData {
  scenes: KeyScene[]
  stats: AdventureStats
  /** The final turn's narration (the epilogue), else the ending summary. */
  epilogue: string
}

export type RecapState = (
  | { status: 'idle' | 'loading'; recap: null; error: null }
  | { status: 'ready'; recap: Recap; error: null }
  | { status: 'error'; recap: null; error: string }
) & {
  /** Read the story again after a failure (M8). */
  retry?: () => void
}

const cache = new Map<string, Promise<RecapData>>()

export function loadRecapData(adventureId: string, logSeq: number): Promise<RecapData> {
  const key = `${adventureId}:${logSeq}`
  let p = cache.get(key)
  if (!p) {
    const base = [db, COLLECTIONS.adventures, adventureId] as const
    p = Promise.all([
      getDocs(query(collection(...base, ADVENTURE_SUBCOLLECTIONS.turns), orderBy('n'))),
      getDocs(collection(...base, ADVENTURE_SUBCOLLECTIONS.rooms)),
      getDocs(collection(...base, ADVENTURE_SUBCOLLECTIONS.characters)),
    ]).then(([t, r, c]) => {
      const turns = t.docs.flatMap((d) => {
        const parsed = TurnRecordSchema.safeParse(d.data())
        return parsed.success ? [parsed.data] : []
      })
      const rooms: Record<string, Room> = {}
      for (const d of r.docs) {
        const parsed = RoomSchema.safeParse(d.data())
        if (parsed.success) rooms[parsed.data.id] = parsed.data
      }
      const characters: Record<string, Character> = {}
      for (const d of c.docs) {
        const parsed = CharacterSchema.safeParse(d.data())
        if (parsed.success) characters[parsed.data.id] = parsed.data
      }
      return { turns, rooms, characters }
    })
    p.catch(() => cache.delete(key))
    cache.set(key, p)
  }
  return p
}

/** Build the recap (pure) from loaded data. */
export function buildRecap(adventure: AdventureDoc, data: RecapData): Recap {
  const scenes = selectKeyScenes({ adventure, turns: data.turns, rooms: data.rooms, characters: data.characters })
  const stats = adventureStats(adventure, data.turns, data.rooms, data.characters)
  const epilogue = endingEntry(data.turns)?.narration?.trim() || adventure.ending?.summary || ''
  return { ...data, scenes, stats, epilogue }
}

export function useRecap(adventureId: string, adventure: AdventureDoc | null, enabled: boolean): RecapState {
  const logSeq = adventure?.logSeq ?? 0
  const [loaded, setLoaded] = useState<{ key: string; data: RecapData | null; error: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${adventureId}:${logSeq}:${attempt}`
  useEffect(() => {
    if (!enabled) return
    let live = true
    loadRecapData(adventureId, logSeq).then(
      (data) => live && setLoaded({ key, data, error: null }),
      (err: unknown) => live && setLoaded({ key, data: null, error: errorText(err) }),
    )
    return () => {
      live = false
    }
  }, [adventureId, logSeq, enabled, key])
  return useMemo<RecapState>(() => {
    if (!enabled || !adventure) return { status: 'idle', recap: null, error: null }
    if (!loaded || loaded.key !== key) return { status: 'loading', recap: null, error: null }
    if (loaded.error || !loaded.data) return { status: 'error', recap: null, error: loaded.error ?? 'unknown error', retry: () => setAttempt((a) => a + 1) }
    return { status: 'ready', recap: buildRecap(adventure, loaded.data), error: null }
  }, [enabled, adventure, loaded, key])
}
